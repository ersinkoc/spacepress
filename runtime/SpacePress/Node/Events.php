<?php
declare(strict_types=1);
namespace SpacePress\Node;

use SpacePress\Js;
use SpacePress\JsAbortSignal;
use SpacePress\JsArray;
use SpacePress\JsClass;
use SpacePress\JsError;
use SpacePress\JsJobs;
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
	private static ?JsSymbol $capture_rejection     = null;
	private static int|float $default_max_listeners = 10;
	private static bool $capture_rejections         = false;
	private JsMap $listeners;
	private bool $capture_listener_rejections;
	/** @var array<string, true> */
	private array $warned                 = array();
	private int|float|null $max_listeners = null;

	private function __construct( bool $capture_rejections = false ) {
		$this->listeners                   = new JsMap();
		$this->capture_listener_rejections = $capture_rejections;
	}

	public static function exports(): array {
		$exports = JsClass::builtin( 'EventEmitter' )->statics->p;
		unset( $exports['name'] );
		$exports['defaultMaxListeners'] = self::$default_max_listeners;
		$exports['captureRejections']   = self::$capture_rejections;
		return $exports;
	}

	public static function initialize( JsObject $receiver, mixed $options = JsUndefined::Value ): void {
		$capture = self::$capture_rejections;
		if ( Js::is_object_value( $options ) ) {
			$requested = Js::dynamicGet( $options, 'captureRejections' );
			if ( JsUndefined::Value !== $requested ) {
				if ( ! is_bool( $requested ) ) {
					throw JsError::node( 'The "options.captureRejections" property must be of type boolean', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
				}
				$capture = $requested;
			}
		}
		self::$instances            ??= new \WeakMap();
		self::$instances[ $receiver ] = new self( $capture );
	}

	public static function class_descriptor(): JsClass {
		$on  = static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::add( $receiver, $name, $listener, false, false );
		$off = static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::remove( $receiver, $name, self::listener( $listener ) );
		return new JsClass(
			null,
			self::initialize( ... ),
			static function (): void {},
			array(
				'on'                  => $on,
				'addListener'         => $on,
				'off'                 => $off,
				'removeListener'      => $off,
				'once'                => static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::add( $receiver, $name, $listener, true, false ),
				'prependListener'     => static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::add( $receiver, $name, $listener, false, true ),
				'prependOnceListener' => static fn ( mixed $receiver, mixed $name = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject => self::add( $receiver, $name, $listener, true, true ),
				'removeAllListeners'  => self::remove_all( ... ),
				'emit'                => self::emit( ... ),
				'listeners'           => static fn ( mixed $receiver, mixed $name = JsUndefined::Value ): JsArray => new JsArray( array_column( self::state( $receiver )->for_event( self::key( $name ) ), 'listener' ) ),
				'rawListeners'        => self::raw_listeners( ... ),
				'listenerCount'       => self::count( ... ),
				'eventNames'          => self::names( ... ),
				'setMaxListeners'     => self::set_max( ... ),
				'getMaxListeners'     => static fn ( mixed $receiver ): int|float => self::state( $receiver )->limit(),
			),
			array(),
			new JsObject(
				array(
					'name'              => 'EventEmitter',
					'once'              => self::once( ... ),
					'listenerCount'     => self::legacy_count( ... ),
					'errorMonitor'      => self::error_monitor(),
					'captureRejectionSymbol' => self::capture_rejection_symbol(),
					'addAbortListener'       => self::add_abort_listener( ... ),
					'getEventListeners' => self::get_listeners( ... ),
					'getMaxListeners'   => static fn ( mixed $emitter = JsUndefined::Value ): int|float => $emitter instanceof JsAbortSignal ? $emitter->max_listeners : self::emitter_state( $emitter )->limit(),
					'setMaxListeners'   => self::set_many( ... ),
				)
			),
			staticAccessors: array(
				'captureRejections'   => array(
					static fn (): bool => self::$capture_rejections,
					static function ( JsClass $receiver, mixed $enabled ): void {
						if ( ! is_bool( $enabled ) ) {
							throw JsError::node( 'The "EventEmitter.captureRejections" property must be of type boolean', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
						}
						self::$capture_rejections = $enabled;
					},
				),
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
		return self::$instances[ $receiver ] ??= new self( self::$capture_rejections );
	}

	private static function emitter_state( mixed $receiver ): self {
		if ( ! $receiver instanceof JsObject || ! isset( self::$instances[ $receiver ] ) ) {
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

	private static function capture_rejection_symbol(): JsSymbol {
		return self::$capture_rejection ??= JsSymbol::for( 'nodejs.rejection' );
	}

	private static function add_abort_listener( mixed $signal = JsUndefined::Value, mixed $listener = JsUndefined::Value ): JsObject {
		if ( ! $signal instanceof JsAbortSignal ) {
			throw JsError::node( 'The "signal" argument must be an instance of AbortSignal', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		$listener = self::listener( $listener );
		if ( $signal->aborted ) {
			JsJobs::enqueue( static fn () => $listener() );
			$dispose = static function (): void {};
		} else {
			$wrapped = static fn ( mixed $event ) => $listener( $event );
			$signal->addEventListener( 'abort', $wrapped, new JsObject( array( 'once' => true ) ) );
			$dispose = static fn () => $signal->removeEventListener( 'abort', $wrapped );
		}
		$result = new JsObject();
		$result->define_symbol( JsSymbol::wellKnown( 'dispose' ), $dispose );
		return $result;
	}

	private function limit(): int|float {
		return $this->max_listeners ?? self::$default_max_listeners;
	}

	private static function set_max( mixed $receiver, mixed $limit = JsUndefined::Value ): JsObject {
		self::state( $receiver )->max_listeners = self::checked_limit( $limit, 'setMaxListeners' );
		return $receiver;
	}

	private static function set_many( mixed $limit = JsUndefined::Value, mixed ...$emitters ): JsUndefined {
		$limit = JsUndefined::Value === $limit ? self::$default_max_listeners : self::checked_limit( $limit, 'setMaxListeners' );
		if ( ! $emitters ) {
			self::$default_max_listeners = $limit;
			return JsUndefined::Value;
		}
		foreach ( $emitters as $emitter ) {
			if ( $emitter instanceof JsAbortSignal ) {
				$emitter->max_listeners = $limit;
			} elseif ( $emitter instanceof JsObject && 'EventEmitter' === $emitter->class?->builtin && ! array_key_exists( 'setMaxListeners', $emitter->p ) ) {
				self::$instances[ $emitter ]->max_listeners = $limit;
			} else {
				$set = Js::dynamicGet( $emitter, 'setMaxListeners' );
				if ( ! $set instanceof \Closure ) {
					throw JsError::node( 'The "eventTargets" argument must be an instance of EventEmitter or EventTarget', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
				}
				Js::invokeWithReceiver( $set, $emitter, array( $limit ) );
			}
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

	private static function add( mixed $receiver, mixed $name, mixed $listener, bool $once, bool $prepend, ?JsPromise $wait = null ): JsObject {
		$listener = self::listener( $listener );
		$state    = self::state( $receiver );
		if ( $state->listeners->has( 'newListener' ) ) {
			self::emit( $receiver, 'newListener', $name, $listener );
		}
		$key = self::key( $name );
		// Both newListener and key coercion can synchronously settle an abortable wait.
		if ( null !== $wait && JsPromise::PENDING !== $wait->state ) {
			return $receiver;
		}
		$list  = $state->for_event( $key );
		$entry = array(
			'listener' => $listener,
			'once'     => $once ? (object) array( 'name' => $name ) : null,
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
		$count = 0;
		foreach ( $list as $entry ) {
			if ( $entry['listener'] === $listener || ( $entry['once']->wrapper ?? null ) === $listener ) {
				++$count;
			}
		}
		return $count;
	}

	private static function get_listeners( mixed $emitter = JsUndefined::Value, mixed $name = JsUndefined::Value ): mixed {
		if ( $emitter instanceof JsAbortSignal ) {
			return 'abort' === $name ? $emitter->abort_listeners() : new JsArray();
		}
		if ( $emitter instanceof JsObject && 'EventEmitter' === $emitter->class?->builtin && ! array_key_exists( 'listeners', $emitter->p ) ) {
			return new JsArray( array_column( self::$instances[ $emitter ]->for_event( self::key( $name ) ), 'listener' ) );
		}
		$listeners = Js::dynamicGet( $emitter, 'listeners' );
		if ( ! $listeners instanceof \Closure ) {
			throw JsError::node( 'The "emitter" argument must be an instance of EventEmitter or EventTarget', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		return Js::invokeWithReceiver( $listeners, $emitter, array( $name ) );
	}

	private static function raw_listeners( mixed $receiver, mixed $name = JsUndefined::Value ): JsArray {
		$result = new JsArray();
		foreach ( self::state( $receiver )->for_event( self::key( $name ) ) as $entry ) {
			$marker   = $entry['once'];
			$listener = $entry['listener'];
			if ( null !== $marker && ! isset( $marker->wrapper ) ) {
				// Only rawListeners exposes the wrapper. Normal emits use the same one-shot marker directly.
				$marker->wrapper = static function ( mixed ...$args ) use ( $receiver, $listener, $marker ): mixed {
					if ( isset( $marker->fired ) ) {
						return JsUndefined::Value;
					}
					$marker->fired = true;
					self::remove( $receiver, $marker->name, $marker );
					return Js::invokeWithReceiver( $listener, $receiver, $args );
				};
				Js::set_function_properties( $marker->wrapper, array( 'listener' => $listener ) );
			}
			$result->a[] = $marker->wrapper ?? $listener;
		}
		return $result;
	}

	private static function legacy_count( mixed $emitter = JsUndefined::Value, mixed $name = JsUndefined::Value ): mixed {
		if ( $emitter instanceof JsObject && 'EventEmitter' === $emitter->class?->builtin && ! array_key_exists( 'listenerCount', $emitter->p ) ) {
			return count( self::$instances[ $emitter ]->for_event( self::key( $name ) ) );
		}
		$count = Js::dynamicGet( $emitter, 'listenerCount' );
		return $count instanceof \Closure ? Js::invokeWithReceiver( $count, $emitter, array( $name ) ) : 0;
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
				$removed = $list && $entry['listener'] !== $listener ? ( $entry['once']->wrapper ?? $entry['listener'] ) : $entry['listener'];
				self::emit( $receiver, 'removeListener', $name, $removed );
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
			if ( count( $list ) > 1 ) {
				self::raw_listeners( $receiver, $names[0] );
			}
			for ( $i = count( $list ) - 1; $i >= 0; --$i ) {
				self::remove( $receiver, $names[0], $list[ $i ]['once'] ?? $list[ $i ]['listener'] );
			}
		}
		return $receiver;
	}

	private static function emit( mixed $receiver, mixed $name = JsUndefined::Value, mixed ...$args ): bool {
		$name  = self::key( $name );
		$state = self::state( $receiver );
		if ( 'error' === $name && $state->listeners->has( self::$error_monitor ) ) {
			self::emit( $receiver, self::$error_monitor, ...$args );
		}
		$list = $state->for_event( $name );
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
				if ( isset( $entry['once']->fired ) ) {
					continue;
				}
				$entry['once']->fired = true;
				self::remove( $receiver, $entry['once']->name, $entry['once'] );
			}
			$result = Js::invokeWithReceiver( $entry['listener'], $receiver, $args );
			if ( $state->capture_listener_rejections && ( $result instanceof JsPromise || is_object( $result ) && JsPromise::may_adopt_thenable( $result ) ) ) {
				JsPromise::from( $result )->then(
					null,
					static function ( mixed $reason ) use ( $receiver, $name, $args ): JsUndefined {
						$handler = Js::dynamicGet( $receiver, self::capture_rejection_symbol() );
						if ( $handler instanceof \Closure ) {
							Js::invokeWithReceiver( $handler, $receiver, array( $reason, $name, ...$args ) );
						} else {
							self::emit( $receiver, 'error', $reason );
						}
						return JsUndefined::Value;
					},
					false
				);
			}
		}
		return (bool) $list;
	}

	private static function once( mixed $receiver = JsUndefined::Value, mixed $name = JsUndefined::Value, mixed $options = JsUndefined::Value ): JsPromise {
		$promise = new JsPromise();
		$signal  = JsUndefined::Value;
		try {
			if ( JsUndefined::Value !== $options ) {
				if ( ! Js::is_object_value( $options ) || $options instanceof JsArray || $options instanceof \Closure || $options instanceof JsClass ) {
					throw JsError::node( 'The "options" argument must be of type object', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
				}
				$signal = Js::dynamicGet( $options, 'signal' );
				if ( JsUndefined::Value !== $signal && ! $signal instanceof JsAbortSignal ) {
					throw JsError::node( 'The "options.signal" property must be an instance of AbortSignal', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
				}
				if ( $signal instanceof JsAbortSignal && $signal->aborted ) {
					throw self::abort_error( $signal );
				}
			}
			if ( ! $receiver instanceof JsObject || ! isset( self::$instances[ $receiver ] ) ) {
				throw JsError::node( 'The "emitter" argument must be an instance of EventEmitter', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
			}
			$listener = null;
			$abort_id = null;
			$on_error = static function ( mixed $error = JsUndefined::Value ) use ( $receiver, $name, $promise, $signal, &$listener, &$abort_id ): void {
				self::remove( $receiver, $name, $listener );
				if ( null !== $abort_id ) {
					$signal->remove_abort_step( $abort_id );
				}
				$promise->reject( $error );
			};
			$listener = static function ( mixed ...$args ) use ( $receiver, $name, $promise, $signal, $on_error, &$abort_id ): void {
				if ( 'error' !== $name ) {
					self::remove( $receiver, 'error', $on_error );
				}
				if ( null !== $abort_id ) {
					$signal->remove_abort_step( $abort_id );
				}
				$promise->resolve( new JsArray( $args ) );
			};
			if ( $signal instanceof JsAbortSignal ) {
				$abort_id = $signal->add_abort_step(
					static function () use ( $receiver, $name, $promise, $signal, $on_error, $listener ): void {
						// removeListener observers may throw or emit another event.
						$promise->reject( self::abort_error( $signal ) );
						try {
							self::remove( $receiver, $name, $listener );
						} finally {
							if ( 'error' !== $name ) {
								self::remove( $receiver, 'error', $on_error );
							}
						}
					}
				);
			}
			$wait = null === $abort_id ? null : $promise;
			self::add( $receiver, $name, $listener, true, false, $wait );
			if ( 'error' !== $name && JsPromise::PENDING === $promise->state ) {
				self::add( $receiver, 'error', $on_error, true, false, $wait );
			}
		} catch ( JsError $error ) {
			$promise->reject( Js::thrownValue( $error ) );
			if ( isset( $abort_id ) ) {
				$signal->remove_abort_step( $abort_id );
				try {
					self::remove( $receiver, $name, $listener );
				} catch ( JsError ) {
					// The setup error already rejected the promise. Keep that first failure.
				}
			}
		}
		return $promise;
	}

	private static function abort_error( JsAbortSignal $signal ): JsError {
		$error        = JsError::node( 'The operation was aborted', 'AbortError', 'ABORT_ERR' );
		$error->cause = $signal->reason;
		return $error;
	}
}
