<?php
declare(strict_types=1);
namespace SpacePress;

/** WeakMap on PHP's native WeakMap: object and unregistered-symbol keys only. */
final class JsWeakMap {

	private \WeakMap $entries;

	public function __construct() {
		$this->entries = new \WeakMap(); }

	public static function canBeHeldWeakly( mixed $value ): bool { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		return is_object( $value ) && ! $value instanceof JsUndefined && ! $value instanceof JsBigInt && ! ( $value instanceof JsSymbol && $value->registered() );
	}

	public function set( mixed $key, mixed $value ): self {
		if ( ! self::canBeHeldWeakly( $key ) ) {
			throw new JsError( 'Invalid value used as weak map key', 'TypeError' ); }
		// PHP WeakMap::offsetExists follows isset semantics, so wrap null values to keep
		// presence independent from the stored JavaScript value.
		$this->entries[ $key ] = array( $value );
		return $this;
	}

	public function get( mixed $key ): mixed {
		return self::canBeHeldWeakly( $key ) && $this->entries->offsetExists( $key ) ? $this->entries[ $key ][0] : JsUndefined::Value;
	}

	public function has( mixed $key ): bool {
		return self::canBeHeldWeakly( $key ) && $this->entries->offsetExists( $key );
	}

	public function delete( mixed $key ): bool {
		if ( ! $this->has( $key ) ) {
			return false; }
		unset( $this->entries[ $key ] );
		return true;
	}
}
