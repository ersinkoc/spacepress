<?php
declare(strict_types=1);
namespace SpacePress;

/** WeakMap on PHP's native WeakMap: object and unregistered-symbol keys only. */
final class JsWeakMap {

	private \WeakMap $entries;
	private static ?\stdClass $null_value = null;

	public function __construct() {
		$this->entries = new \WeakMap(); }

	public static function canBeHeldWeakly( mixed $value ): bool { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Preserve the existing PHP method name.
		return is_object( $value ) && ! $value instanceof JsUndefined && ! $value instanceof JsBigInt && ! ( $value instanceof JsSymbol && $value->registered() );
	}

	public function set( mixed $key, mixed $value ): self {
		if ( ! self::canBeHeldWeakly( $key ) ) {
			throw new JsError( 'Invalid value used as weak map key', 'TypeError' ); }
		// A native WeakMap treats a null entry as absent.
		$this->entries[ $key ] = $value ?? ( self::$null_value ??= new \stdClass() );
		return $this;
	}

	public function get( mixed $key ): mixed {
		$value = is_object( $key ) ? ( $this->entries[ $key ] ?? JsUndefined::Value ) : JsUndefined::Value;
		return self::$null_value === $value ? null : $value;
	}

	public function has( mixed $key ): bool {
		return is_object( $key ) && isset( $this->entries[ $key ] );
	}

	public function delete( mixed $key ): bool {
		if ( ! $this->has( $key ) ) {
			return false; }
		unset( $this->entries[ $key ] );
		return true;
	}

	/** Internal inspection view; iteration never becomes part of the JavaScript WeakMap surface. */
	public function inspectEntries(): \Generator { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Internal bridge for Node inspect parity.
		foreach ( $this->entries as $key => $value ) {
			yield array( $key, self::$null_value === $value ? null : $value );
		}
	}
}
