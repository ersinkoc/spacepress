<?php
declare(strict_types=1);
namespace SpacePress\Node;

use SpacePress\Js;
use SpacePress\JsArray;
use SpacePress\JsBigInt;
use SpacePress\JsError;
use SpacePress\JsObject;
use SpacePress\JsSymbol;
use SpacePress\JsText;
use SpacePress\JsTypedArray;
use SpacePress\JsUndefined;

/** The legacy Node querystring module uses a null-prototype object and keeps repeated keys. */
final class QueryString {
	public static function exports(): array {
		$parse     = self::parse( ... );
		$stringify = self::stringify( ... );
		return array(
			'parse'          => $parse,
			'decode'         => $parse,
			'stringify'      => $stringify,
			'encode'         => $stringify,
			'escape'         => self::escape( ... ),
			'unescape'       => self::unescape( ... ),
			'unescapeBuffer' => self::unescape_buffer( ... ),
		);
	}

	private static function delimiter( mixed $value, string $fallback ): string {
		return Js::truthy( $value ) ? Js::str( $value ) : $fallback;
	}

	private static function parse( mixed $query = JsUndefined::Value, mixed $sep = JsUndefined::Value, mixed $eq = JsUndefined::Value, mixed $options = JsUndefined::Value ): JsObject {
		$pairs = new JsObject( array(), null, true );
		if ( ! is_string( $query ) || '' === $query ) {
			return $pairs;
		}
		$sep       = self::delimiter( $sep, '&' );
		$eq        = self::delimiter( $eq, '=' );
		$remaining = 1000;
		$decoder   = null;
		if ( ! Js::isNullish( $options ) ) {
			// Node reads options again after checking their types. Accessors can observe each read.
			$max = Js::dynamicGet( $options, 'maxKeys' );
			if ( is_int( $max ) || is_float( $max ) ) {
				$remaining = Js::toNumber( Js::dynamicGet( $options, 'maxKeys' ) ) > 0 ? Js::toNumber( Js::dynamicGet( $options, 'maxKeys' ) ) : -1;
			}
			if ( Js::dynamicGet( $options, 'decodeURIComponent' ) instanceof \Closure ) {
				$decoder = Js::dynamicGet( $options, 'decodeURIComponent' );
				if ( Module::get( 'querystring' )->member( 'unescape' ) === $decoder ) {
					$decoder = null;
				} elseif ( ! $decoder instanceof \Closure ) {
					$decoder = self::unescape( ... );
				}
			}
		}

		// With standard delimiters and complete escapes, native splits preserve Node's field boundaries.
		if ( null === $decoder && '&' === $sep && '=' === $eq && ! preg_match( '/%(?![0-9a-f]{2})/i', $query ) ) {
			$query = str_replace( '+', ' ', $query );
			$start = 0;
			do {
				$end  = strpos( $query, $sep, $start );
				$pair = false === $end ? substr( $query, $start ) : substr( $query, $start, $end - $start );
				if ( '' !== $pair ) {
					$fields = explode( $eq, $pair, 2 );
					$key    = $fields[0];
					$value  = $fields[1] ?? '';
					self::put_pair( $pairs, str_contains( $key, '%' ) ? self::unescape( $key ) : $key, str_contains( $value, '%' ) ? self::unescape( $value ) : $value );
				}
				if ( false === $end || 0.0 === (float) --$remaining ) {
					return $pairs;
				}
				$start = $end + 1;
			} while ( true );
		}

		$separator   = str_split( self::utf16( $sep ), 2 );
		$assignment  = str_split( self::utf16( $eq ), 2 );
		$sep_length  = count( $separator );
		$eq_length   = count( $assignment );
		$custom      = null !== $decoder;
		$space       = $custom ? self::utf16( '%20' ) : " \0";
		$query       = self::utf16( $query );
		$length      = strlen( $query );
		$start       = 0;
		$sep_match   = 0;
		$eq_match    = 0;
		$percent_run = 0;
		$fields      = array( '', '' );
		$encoded     = array( $custom, $custom );

		for ( $i = 0; $i < $length; $i += 2 ) {
			$unit = substr( $query, $i, 2 );
			if ( ( $separator[ $sep_match ] ?? null ) === $unit ) {
				++$sep_match;
				if ( $sep_match === $sep_length ) {
					$end   = $i + 2 - $sep_match * 2;
					$field = (int) ( $eq_match === $eq_length );
					if ( $start < $end ) {
						$fields[ $field ] .= substr( $query, $start, $end - $start );
					}
					if ( 1 === $field || '' !== $fields[0] ) {
						self::put_pair( $pairs, self::decode_field( $fields[0], $encoded[0], $decoder ), self::decode_field( $fields[1], $encoded[1], $decoder ) );
					}
					--$remaining;
					if ( 0.0 === (float) $remaining ) {
						return $pairs;
					}
					$start       = $i + 2;
					$sep_match   = 0;
					$eq_match    = 0;
					$percent_run = 0;
					$fields      = array( '', '' );
					$encoded     = array( $custom, $custom );
				}
				continue;
			}
			// Pair separators take precedence. A failed partial match discards progress instead of
			// reconsidering the preceding character as the start of another separator.
			$sep_match = 0;
			$field     = (int) ( $eq_match === $eq_length );
			if ( 0 === $field ) {
				if ( ( $assignment[ $eq_match ] ?? null ) === $unit ) {
					++$eq_match;
					if ( $eq_match === $eq_length ) {
						$end = $i + 2 - $eq_match * 2;
						if ( $start < $end ) {
							$fields[0] .= substr( $query, $start, $end - $start );
						}
						$start       = $i + 2;
						$percent_run = 0;
					}
					continue;
				}
				$eq_match = 0;
			}
			if ( "+\0" === $unit ) {
				$fields[ $field ] .= substr( $query, $start, $i - $start ) . $space;
				$start             = $i + 2;
				if ( 1 === $field || $encoded[0] ) {
					continue;
				}
			}
			// Node starts looking for value escapes as soon as the key is known to need decoding.
			$target = $encoded[0] ? 1 : $field;
			if ( ! $encoded[ $target ] ) {
				$percent_run = match ( true ) {
					"%\0" === $unit => 1,
					$percent_run > 0 && "\0" === $unit[1] && ctype_xdigit( $unit[0] ) => $percent_run + 1,
					default => 0,
				};
				$encoded[ $target ] = 3 === $percent_run;
			}
		}
		if ( $start < $length ) {
			$field = (int) ( $eq_match === $eq_length );
			if ( 0 === $field || $sep_match < $sep_length ) {
				$fields[ $field ] .= substr( $query, $start );
			}
		} elseif ( 0 === $eq_match && '' === $fields[0] ) {
			return $pairs;
		}
		self::put_pair( $pairs, self::decode_field( $fields[0], $encoded[0], $decoder ), self::decode_field( $fields[1], $encoded[1], $decoder ) );
		return $pairs;
	}

	private static function utf16( string $value ): string {
		return mb_convert_encoding( $value, 'UTF-16LE', 'UTF-8' );
	}

	private static function decode_field( string $field, bool $encoded, ?\Closure $decoder ): mixed {
		$text = mb_convert_encoding( $field, 'UTF-8', 'UTF-16LE' );
		if ( ! $encoded || '' === $text ) {
			return $text;
		}
		if ( null !== $decoder ) {
			try {
				return $decoder( $text );
			} catch ( JsError ) {
				// Node falls back to its built-in decoder for a failed custom conversion.
			}
		}
		return self::unescape( $text, true );
	}

	private static function put_pair( JsObject $pairs, mixed $key, mixed $value ): void {
		// The result is a fresh null-prototype object. Only custom decoders can return non-string keys.
		if ( is_string( $key ) && ! array_key_exists( $key, $pairs->p ) ) {
			$pairs->p[ $key ] = $value;
			return;
		}
		$key      = $key instanceof JsSymbol ? $key : Js::key( $key );
		$previous = Js::dynamicGet( $pairs, $key );
		if ( null === $previous ) {
			throw new JsError( 'Cannot read properties of null', 'TypeError' );
		}
		if ( $previous instanceof JsArray ) {
			$previous->a[] = $value;
		} else {
			Js::dynamicSet( $pairs, $key, JsUndefined::Value === $previous ? $value : new JsArray( array( $previous, $value ) ) );
		}
	}

	private static function stringify( mixed $value = JsUndefined::Value, mixed $sep = JsUndefined::Value, mixed $eq = JsUndefined::Value, mixed $options = JsUndefined::Value ): string {
		$encode = null;
		if ( ! Js::isNullish( $options ) && Js::dynamicGet( $options, 'encodeURIComponent' ) instanceof \Closure ) {
			$encode = Js::dynamicGet( $options, 'encodeURIComponent' );
			if ( ! $encode instanceof \Closure ) {
				$encode = static fn () => throw new JsError( 'encode is not a function', 'TypeError' );
			}
		}
		if ( ! $value instanceof JsObject && ! $value instanceof JsArray ) {
			return '';
		}
		$keys = Js::dynamicKeys( $value )->a;
		if ( ! $keys ) {
			return '';
		}
		$fields = '';
		foreach ( $keys as $key ) {
			$item       = Js::dynamicGet( $value, $key );
			$assignment = self::delimiter( $eq, '=' );
			$prefix     = ( null === $encode ? self::escape( $key ) : Js::str( $encode( $key ) ) ) . $assignment;
			$array  = $item instanceof JsArray;
			$length = $array ? count( $item->a ) : 1;
			if ( 0 === $length ) {
				continue;
			}
			if ( '' !== $fields ) {
				$fields .= self::delimiter( $sep, '&' );
			}
			for ( $i = 0; $i < $length; ++$i ) {
				if ( $i > 0 ) {
					$fields .= self::delimiter( $sep, '&' );
				}
				$text    = self::primitive( $array ? ( $item->a[ $i ] ?? null ) : $item );
				$fields .= $prefix . ( null === $encode ? self::escape( $text ) : Js::str( $encode( $text ) ) );
			}
		}
		return $fields;
	}

	private static function primitive( mixed $value ): string {
		return match ( true ) {
			is_string( $value ), is_bool( $value ), $value instanceof JsBigInt => Js::str( $value ),
			is_int( $value ), is_float( $value ) => is_finite( (float) $value ) ? Js::str( $value ) : '',
			default => '',
		};
	}

	private static function escape( mixed $value = JsUndefined::Value ): string {
		return strtr(
			rawurlencode( Js::str( $value ) ),
			array(
				'%21' => '!',
				'%27' => "'",
				'%28' => '(',
				'%29' => ')',
				'%2A' => '*',
			)
		);
	}

	private static function unescape( mixed $value = JsUndefined::Value, mixed $decode_spaces = false ): string {
		$text  = Js::str( $value );
		$bytes = rawurldecode( $text );
		if ( mb_check_encoding( $bytes, 'UTF-8' ) && ! preg_match( '/%(?![0-9a-f]{2})/i', $text ) ) {
			return $bytes;
		}
		// Node's fallback copies the low byte of each unescaped UTF-16 code unit.
		if ( Js::truthy( $decode_spaces ) ) {
			$text = str_replace( '+', ' ', $text );
		}
		$bytes = preg_replace_callback(
			'/%[0-9a-f]{2}|[^\x00-\x7f]+/iu',
			static fn ( array $part ): string => '%' === $part[0][0] ? rawurldecode( $part[0] ) : Buffer::decode( $part[0], 'latin1' ),
			$text
		);
		return JsText::decode( $bytes, false, true );
	}

	private static function unescape_buffer( mixed $value = JsUndefined::Value, mixed $decode_spaces = false ): JsTypedArray {
		$unpacked = unpack( 'v*', mb_convert_encoding( Js::str( $value ), 'UTF-16LE', 'UTF-8' ) );
		$units    = array_values( false === $unpacked ? array() : $unpacked );
		$out      = '';
		$count    = count( $units );
		for ( $index = 0; $index < $count; ++$index ) {
			$unit = $units[ $index ];
			if ( 0x2B === $unit && Js::truthy( $decode_spaces ) ) {
				$out .= ' ';
				continue;
			}
			if ( 0x25 === $unit && $index + 2 < $count ) {
				$high_unit = $units[ $index + 1 ];
				$low_unit  = $units[ $index + 2 ];
				if ( $high_unit <= 0x7F && $low_unit <= 0x7F && ctype_xdigit( chr( $high_unit ) ) && ctype_xdigit( chr( $low_unit ) ) ) {
					$out   .= chr( hexdec( chr( $high_unit ) ) * 16 + hexdec( chr( $low_unit ) ) );
					$index += 2;
					continue;
				}
			}
			$out .= chr( $unit & 0xFF );
		}
		return Buffer::wrap( $out );
	}
}
