<?php
declare(strict_types=1);
namespace SpacePress\Node;

use SpacePress\Js;
use SpacePress\JsAbortSignal;
use SpacePress\JsArray;
use SpacePress\JsClass;
use SpacePress\JsError;
use SpacePress\JsMap;
use SpacePress\JsObject;
use SpacePress\JsPromise;
use SpacePress\JsSymbol;
use SpacePress\JsUndefined;

/** The listener state attached to EventEmitter instances, including JavaScript subclasses. */
final class Events {
	/** @var \WeakMap<JsObject, self>|null */
	private static ?\WeakMap $instances             = null;
	private static ?JsSymbol $error_monitor         = null;
	private static int|float $default_max_listeners = 10;
	private JsMap $listeners;
	/** @var array<string, true> */
	private array $warned                 = array();
	private int|float|null $max_listeners = null;

	private function __construct() {
		$this->listeners = new JsMap();
	}

	public static function exports(): array {
		$class = JsClass::builtin( 'EventEmitter' );
		return array(
			'EventEmitter'      => $class,
			'once'              => $class->get( 'once' ),
			'listenerCount'     => $class->get( 'listenerCount' ),
			'getEventListeners' => static fn ( mixed $emitter = JsUndefined::Value, mixed $name = JsUndefined::Value ): JsArray => new JsArray(
				array_column( self::emitter_state( $emitter )->for_event( self::key( $name ) ), 'listener' )
			),
			'getMaxListeners'   => static fn ( mixed $emitter = JsUndefined::Value ): int|float => self::emitter_state( $emitter )->limit(),
			'setMaxListeners'   => self::set_many( ... ),
			'errorMonitor'      => self::error_monitor(),
		);
	}

	public static function initialize( JsObject $receiver ): void {
		self::$instances            ??= new \WeakMap();
		self::$instances[ $receiver ] = new self();
	}

	public static function class_descriptor(): JsClass {
		$on  = static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::add( $receiver, $name, $listener, false, false );
		$off = static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::remove( $receiver, $name, self::listener( $listener ) );
		return new JsClass(
			null,
			self::initialize( ... ),
			static function (): void {},
			array(
				'on'                 => $on,
				'addListener'        => $on,
				'off'                => $off,
				'removeListener'     => $off,
				'once'               => static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::add( $receiver, $name, $listener, true, false ),
				'prependListener'    => static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::add( $receiver, $name, $listener, false, true ),
				'prependOnceListener' => static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::add( $receiver, $name, $listener, true, true ),
				'removeAllListeners' => self::remove_all( ... ),
				'emit'               => self::emit( ... ),
				'listeners'          => static fn ( mixed $receiver, mixed $name = JsUndefined::Value ): JsArray => new JsArray( array_column( self::state( $receiver )->for_event( self::key( $name ) ), 'listener' ) ),
				'rawListeners'        => static fn ( mixed $receiver, mixed $name = JsUndefined::Value ): JsArray => new JsArray(
					array_map( static fn ( array $entry ): \Closure => $entry['once']->wrapper ?? $entry['listener'], self::state( $receiver )->for_event( self::key( $name ) ) )
				),
				'listenerCount'      => self::count( ... ),
				'eventNames'         => self::names( ... ),
				'setMaxListeners'    => self::set_max( ... ),
				'getMaxListeners'    => static fn ( mixed $receiver ): int|float => self::state( $receiver )->limit(),
			),
			array(),
			new JsObject(
				array(
					'name'          => 'EventEmitter',
					'once'          => self::once( ... ),
					'listenerCount' => self::legacy_count( ... ),
					'errorMonitor'  => self::error_monitor(),
				)
			),
			staticAccessors: array(
				'defaultMaxListeners' => array(
					static fn (): int|float => self::$default_max_listeners,
					static function ( JsClass $receiver, mixed $limit ): void {
						self::$default_max_listeners = self::checked_limit( $limit, 'defaultMaxListeners' );
					},
				),
			),
			builtin: 'EventEmitter',
		);
	}

	private static function state( mixed $receiver ): self {
		if ( ! $receiver instanceof JsObject ) {
			throw new JsError( 'EventEmitter method called on an incompatible receiver', 'TypeError' );
		}
		self::$instances                     ??= new \WeakMap();
		return self::$instances[ $receiver ] ??= new self();
	}

	private static function emitter_state( mixed $receiver ): self {
		if ( ! $receiver instanceof JsObject || null === self::$instances || ! isset( self::$instances[ $receiver ] ) ) {
			throw JsError::node( 'The "emitter" argument must be an instance of EventEmitter or EventTarget', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		return self::$instances[ $receiver ];
	}

	private static function key( mixed $name ): string|JsSymbol {
		return $name instanceof JsSymbol ? $name : Js::key( $name );
	}

	private static function error_monitor(): JsSymbol {
		return self::$error_monitor ??= JsSymbol::create( new JsArray( array( 'events.errorMonitor' ) ) );
	}

	private function limit(): int|float {
		return $this->max_listeners ?? self::$default_max_listeners;
	}

	private static function set_max( mixed $receiver, mixed $limit = JsUndefined::Value ): JsObject {
		self::state( $receiver )->max_listeners = self::checked_limit( $limit, 'setMaxListeners' );
		return $receiver;
	}

	private static function set_many( mixed $limit = JsUndefined::Value, mixed ...$emitters ): JsUndefined {
		$limit = self::checked_limit( $limit, 'setMaxListeners' );
		if ( ! $emitters ) {
			self::$default_max_listeners = $limit;
			return JsUndefined::Value;
		}
		foreach ( $emitters as $emitter ) {
			self::emitter_state( $emitter )->max_listeners = $limit;
		}
		return JsUndefined::Value;
	}

	private static function checked_limit( mixed $limit, string $name ): int|float {
		if ( ! is_int( $limit ) && ! is_float( $limit ) ) {
			throw JsError::node( 'The "' . $name . '" argument must be of type number', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		if ( is_nan( (float) $limit ) || $limit < 0 ) {
			throw JsError::node( 'The value of "' . $name . '" must be a non-negative number', 'RangeError', 'ERR_OUT_OF_RANGE' );
		}
		return $limit;
	}

	private static function names( mixed $receiver ): JsArray {
		$strings = array();
		$symbols = array();
		foreach ( self::state( $receiver )->listeners->keysIterator() as $key ) {
			if ( $key instanceof JsSymbol ) {
				$symbols[] = $key;
			} else {
				$strings[ $key ] = true;
			}
		}
		return new JsArray( array_merge( array_map( 'strval', Js::ownKeys( $strings ) ), $symbols ) );
	}

	/** @return list<array{listener: \Closure, once: ?\stdClass}> */
	private function for_event( string|JsSymbol $name ): array {
		$list = $this->listeners->get( $name );
		return is_array( $list ) ? $list : array();
	}

	private static function listener( mixed $value ): \Closure {
		if ( ! $value instanceof \Closure ) {
			throw JsError::node( 'The "listener" argument must be of type function', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		return $value;
	}

	private static function add( mixed $receiver, mixed $name, mixed $listener, bool $once, bool $prepend ): JsObject {
		$listener = self::listener( $listener );
		$state    = self::state( $receiver );
		if ( $state->listeners->has( 'newListener' ) ) {
			self::emit( $receiver, 'newListener', $name, $listener );
		}
		$key   = self::key( $name );
		$list  = $state->for_event( $key );
		$marker = null;
		if ( $once ) {
			$marker          = (object) array( 'name' => $name );
			$marker->wrapper = static function ( mixed ...$args ) use ( $receiver, $listener, $marker ): mixed {
				if ( isset( $marker->fired ) ) {
					return JsUndefined::Value;
				}
				$marker->fired = true;
				self::remove( $receiver, $marker->name, $marker );
				return Js::invokeWithReceiver( $listener, $receiver, $args );
			};
		}
		$entry = array(
			'listener' => $listener,
			'once'     => $marker,
		);
		if ( $prepend ) {
			array_unshift( $list, $entry );
		} else {
			$list[] = $entry;
		}
		$state->listeners->set( $key, $list );
		$limit = $state->limit();
		$count = count( $list );
		if ( $count > 1 && $limit > 0 && $count > $limit && ! isset( $state->warned[ JsMap::key( $key ) ] ) ) {
			$state->warned[ JsMap::key( $key ) ] = true;
			$message                             = 'MaxListenersExceededWarning: ' . $count . ' ' . Js::stringOf( $key ) . ' listeners added to EventEmitter. MaxListeners is ' . $limit;
			error_log( $message ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- Node warns when a listener list grows past its limit.
		}
		return $receiver;
	}

	private static function count( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): int {
		$list = self::state( $receiver )->for_event( self::key( $name ) );
		if ( Js::isNullish( $listener ) ) {
			return count( $list );
		}
		return count( array_filter( $list, static fn ( array $entry ): bool => $entry['listener'] === $listener ) );
	}

	private static function legacy_count( mixed $emitter = JsUndefined::Value, mixed $name = JsUndefined::Value ): int {
		if ( ! $emitter instanceof JsObject || null === self::$instances || ! isset( self::$instances[ $emitter ] ) ) {
			return 0;
		}
		return count( self::$instances[ $emitter ]->for_event( self::key( $name ) ) );
	}

	private static function remove( mixed $receiver, mixed $name, object $listener ): JsObject {
		$state = self::state( $receiver );
		$key   = self::key( $name );
		$list  = $state->for_event( $key );
		for ( $i = count( $list ) - 1; $i >= 0; --$i ) {
			$entry = $list[ $i ];
			if ( $entry['listener'] !== $listener && $entry['once'] !== $listener && ( $entry['once']->wrapper ?? null ) !== $listener ) {
				continue;
			}
			array_splice( $list, $i, 1 );
			if ( $state->warned && count( $list ) <= 1 ) {
				unset( $state->warned[ JsMap::key( $key ) ] );
			}
			if ( $list ) {
				$state->listeners->set( $key, $list );
			} else {
				$state->listeners->delete( $key );
			}
			if ( $state->listeners->has( 'removeListener' ) ) {
				self::emit( $receiver, 'removeListener', $name, $entry['listener'] );
			}
			break;
		}
		return $receiver;
	}

	private static function remove_all( mixed $receiver, mixed ...$names ): JsObject {
		$state   = self::state( $receiver );
		$observe = $state->listeners->has( 'removeListener' );
		if ( ! $names ) {
			if ( $observe ) {
				foreach ( self::names( $receiver )->a as $key ) {
					if ( 'removeListener' !== $key ) {
						self::remove_all( $receiver, $key );
					}
				}
				self::remove_all( $receiver, 'removeListener' );
			}
			$state->listeners = new JsMap();
			$state->warned    = array();
			return $receiver;
		}
		$key = self::key( $names[0] );
		if ( ! $observe ) {
			$state->listeners->delete( $key );
			unset( $state->warned[ JsMap::key( $key ) ] );
		} else {
			$list = $state->for_event( $key );
			for ( $i = count( $list ) - 1; $i >= 0; --$i ) {
				self::remove( $receiver, $names[0], $list[ $i ]['once'] ?? $list[ $i ]['listener'] );
			}
		}
		return $receiver;
	}

	private static function emit( mixed $receiver, mixed $name = JsUndefined::Value, mixed ...$args ): bool {
		$name = self::key( $name );
		if ( 'error' === $name && self::state( $receiver )->for_event( self::error_monitor() ) ) {
			self::emit( $receiver, self::error_monitor(), ...$args );
		}
		$list = self::state( $receiver )->for_event( $name );
		if ( ! $list && 'error' === $name ) {
			$reason = array_key_exists( 0, $args ) ? $args[0] : JsUndefined::Value;
			if ( Js::isError( $reason ) ) {
				throw Js::throwable( $reason );
			}
			// The message can reach HTTP responses and stored job failures.
			throw JsError::node( 'Unhandled error.', 'Error', 'ERR_UNHANDLED_ERROR' );
		}
		foreach ( $list as $entry ) {
			if ( $entry['once'] ) {
				( $entry['once']->wrapper )( ...$args );
				continue;
			}
			Js::invokeWithReceiver( $entry['listener'], $receiver, $args );
		}
		return (bool) $list;
	}

	private static function once( mixed $receiver = JsUndefined::Value, mixed $name = JsUndefined::Value, mixed $options = JsUndefined::Value ): JsPromise {
		$promise = new JsPromise();
		if ( ! $receiver instanceof JsObject || ! isset( self::$instances[ $receiver ] ) ) {
			$promise->reject( JsError::node( 'The "emitter" argument must be an instance of EventEmitter', 'TypeError', 'ERR_INVALID_ARG_TYPE' ) );
			return $promise;
		}
		$signal = $options instanceof JsObject ? Js::dynamicGet( $options, 'signal' ) : JsUndefined::Value;
		if ( JsUndefined::Value !== $signal && ! $signal instanceof JsAbortSignal ) {
			$promise->reject( JsError::node( 'The "options.signal" property must be an instance of AbortSignal', 'TypeError', 'ERR_INVALID_ARG_TYPE' ) );
			return $promise;
		}
		if ( $signal instanceof JsAbortSignal && $signal->aborted ) {
			$promise->reject( self::abort_error() );
			return $promise;
		}
		$listener = null;
		$on_abort = null;
		$on_error = static function ( mixed $error = JsUndefined::Value ) use ( $receiver, $name, $promise, $signal, &$listener, &$on_abort ): void {
			self::remove( $receiver, $name, $listener );
			if ( $signal instanceof JsAbortSignal ) {
				$signal->removeEventListener( 'abort', $on_abort );
			}
			$promise->reject( $error );
		};
		$listener = static function ( mixed ...$args ) use ( $receiver, $name, $promise, $signal, $on_error, &$on_abort ): void {
			if ( 'error' !== $name ) {
				self::remove( $receiver, 'error', $on_error );
			}
			if ( $signal instanceof JsAbortSignal ) {
				$signal->removeEventListener( 'abort', $on_abort );
			}
			$promise->resolve( new JsArray( $args ) );
		};
		$on_abort = static function () use ( $receiver, $name, $promise, $on_error, &$listener ): void {
			self::remove( $receiver, $name, $listener );
			if ( 'error' !== $name ) {
				self::remove( $receiver, 'error', $on_error );
			}
			$promise->reject( self::abort_error() );
		};
		try {
			self::add( $receiver, $name, $listener, true, false );
			if ( 'error' !== $name ) {
				self::add( $receiver, 'error', $on_error, true, false );
			}
			if ( $signal instanceof JsAbortSignal ) {
				$signal->addEventListener( 'abort', $on_abort, new JsObject( array( 'once' => true ) ) );
			}
		} catch ( JsError $error ) {
			$promise->reject( Js::thrownValue( $error ) );
		}
		return $promise;
	}

	private static function abort_error(): JsError {
		return JsError::node( 'The operation was aborted', 'AbortError', 'ABORT_ERR' );
	}
}
