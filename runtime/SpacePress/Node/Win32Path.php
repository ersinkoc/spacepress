<?php
declare(strict_types=1);
namespace SpacePress\Node;

use SpacePress\Js;
use SpacePress\JsError;
use SpacePress\JsUndefined;

/** Platform-independent implementation of Node's path.win32 string operations. */
final class Win32Path {
	public static function exports(): array {
		return array(
			'normalize'  => self::normalize( ... ),
			'join'       => self::join( ... ),
			'resolve'    => self::resolve( ... ),
			'relative'   => self::relative( ... ),
			'dirname'    => self::dirname( ... ),
			'basename'   => self::basename( ... ),
			'extname'    => self::extname( ... ),
			'isAbsolute' => static fn ( mixed $path = JsUndefined::Value ): bool => self::root( self::string( $path ) )['absolute'],
			'sep'        => '\\',
			'delimiter'  => ';',
			'win32'      => Module::get( 'path.win32' ),
			'posix'      => Module::get( 'path' ),
		);
	}

	private static function string( mixed $path, string $name = 'path' ): string {
		if ( ! is_string( $path ) ) {
			throw JsError::node( 'The "' . $name . '" argument must be of type string', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		return $path;
	}

	private static function separator( string $character ): bool {
		return '\\' === $character || '/' === $character;
	}

	/** @return array{device: string, end: int, absolute: bool, unc: bool} */
	private static function root( string $path ): array {
		$length = strlen( $path );
		$result = array( 'device' => '', 'end' => 0, 'absolute' => false, 'unc' => false );
		if ( 0 === $length ) {
			return $result;
		}
		if ( self::separator( $path[0] ) ) {
			$result['absolute'] = true;
			$result['end']      = 1;
			if ( $length > 1 && self::separator( $path[1] ) ) {
				$at           = 2;
				$server_start = $at;
				while ( $at < $length && ! self::separator( $path[ $at ] ) ) {
					++$at;
				}
				$server = substr( $path, $server_start, $at - $server_start );
				while ( $at < $length && self::separator( $path[ $at ] ) ) {
					++$at;
				}
				$share_start = $at;
				while ( $at < $length && ! self::separator( $path[ $at ] ) ) {
					++$at;
				}
				$share = substr( $path, $share_start, $at - $share_start );
				if ( '' !== $server && '' !== $share ) {
					$result['device'] = '\\\\' . $server . '\\' . $share;
					$result['end']    = $at;
					$result['unc']    = true;
				}
			}
			return $result;
		}
		if ( $length >= 2 && ctype_alpha( $path[0] ) && ':' === $path[1] ) {
			$result['device'] = substr( $path, 0, 2 );
			$result['end']    = 2;
			if ( $length > 2 && self::separator( $path[2] ) ) {
				$result['absolute'] = true;
				$result['end']      = 3;
			}
		}
		return $result;
	}

	/** @return list<string> */
	private static function components( string $path, bool $absolute ): array {
		$parts = preg_split( '#[\\\\/]#', $path );
		$out   = array();
		foreach ( $parts as $part ) {
			if ( '' === $part || '.' === $part ) {
				continue;
			}
			if ( '..' === $part ) {
				if ( $out && '..' !== end( $out ) ) {
					array_pop( $out );
					continue;
				}
				if ( $absolute ) {
					continue;
				}
			}
			$out[] = $part;
		}
		return $out;
	}

	private static function normalize( mixed $path = JsUndefined::Value ): string {
		$path = self::string( $path );
		if ( '' === $path ) {
			return '.';
		}
		$root     = self::root( $path );
		$tail     = implode( '\\', self::components( substr( $path, $root['end'] ), $root['absolute'] ) );
		$trailing = self::separator( $path[ strlen( $path ) - 1 ] );
		if ( '' === $tail && ! $root['absolute'] ) {
			$tail = '.';
		}
		if ( '' !== $tail && $trailing ) {
			$tail .= '\\';
		}
		if ( $root['unc'] ) {
			return $root['device'] . '\\' . $tail;
		}
		return $root['device'] . ( $root['absolute'] ? '\\' : '' ) . $tail;
	}

	private static function join( mixed ...$paths ): string {
		$paths = array_map( self::string( ... ), $paths );
		$paths = array_values( array_filter( $paths, static fn ( string $path ): bool => '' !== $path ) );
		return $paths ? self::normalize( implode( '\\', $paths ) ) : '.';
	}

	private static function resolve( mixed ...$paths ): string {
		$device  = '';
		$tail    = '';
		$absolute = false;
		for ( $i = count( $paths ) - 1; $i >= -1; --$i ) {
			$path = $i >= 0 ? self::string( $paths[ $i ], "paths[$i]" ) : '\\';
			if ( '' === $path ) {
				continue;
			}
			$root = self::root( $path );
			if ( '' !== $root['device'] ) {
				if ( '' !== $device && 0 !== strcasecmp( $device, $root['device'] ) ) {
					continue;
				}
				$device = $root['device'];
			}
			if ( $absolute ) {
				if ( '' !== $device ) {
					break;
				}
				continue;
			}
			$tail     = substr( $path, $root['end'] ) . '\\' . $tail;
			$absolute = $root['absolute'];
			if ( $absolute && '' !== $device ) {
				break;
			}
		}
		return self::normalize( $device . ( $absolute ? '\\' : '' ) . rtrim( $tail, '\\\\/' ) );
	}

	private static function relative( mixed $from = JsUndefined::Value, mixed $to = JsUndefined::Value ): string {
		$from = self::resolve( self::string( $from, 'from' ) );
		$to   = self::resolve( self::string( $to, 'to' ) );
		if ( 0 === strcasecmp( $from, $to ) ) {
			return '';
		}
		$from_root = self::root( $from );
		$to_root   = self::root( $to );
		if ( 0 !== strcasecmp( $from_root['device'], $to_root['device'] ) ) {
			return $to;
		}
		$from_parts = self::components( substr( $from, $from_root['end'] ), true );
		$to_parts   = self::components( substr( $to, $to_root['end'] ), true );
		$common     = 0;
		while ( isset( $from_parts[ $common ], $to_parts[ $common ] ) && 0 === strcasecmp( $from_parts[ $common ], $to_parts[ $common ] ) ) {
			++$common;
		}
		return implode( '\\', array_merge( array_fill( 0, count( $from_parts ) - $common, '..' ), array_slice( $to_parts, $common ) ) );
	}

	private static function dirname( mixed $path = JsUndefined::Value ): string {
		$path = self::string( $path );
		if ( '' === $path ) {
			return '.';
		}
		$root = self::root( $path );
		$end  = strlen( $path );
		while ( $end > $root['end'] && self::separator( $path[ $end - 1 ] ) ) {
			--$end;
		}
		for ( $i = $end - 1; $i >= $root['end']; --$i ) {
			if ( ! self::separator( $path[ $i ] ) ) {
				continue;
			}
			if ( $root['unc'] && $i === $root['end'] ) {
				return substr( $path, 0, $i ) . '\\';
			}
			return 0 === $i ? $path[0] : substr( $path, 0, $i );
		}
		return $root['end'] > 0 ? substr( $path, 0, $root['end'] ) : '.';
	}

	private static function basename( mixed $path = JsUndefined::Value, mixed $suffix = JsUndefined::Value ): string {
		$suffix = JsUndefined::Value === $suffix ? '' : self::string( $suffix, 'suffix' );
		$path   = self::string( $path );
		$start  = strlen( $path ) >= 2 && ctype_alpha( $path[0] ) && ':' === $path[1] ? 2 : 0;
		$end    = strlen( $path );
		while ( $end > $start && self::separator( $path[ $end - 1 ] ) ) {
			--$end;
		}
		for ( $i = $end - 1; $i >= $start; --$i ) {
			if ( self::separator( $path[ $i ] ) ) {
				$start = $i + 1;
				break;
			}
		}
		$base = substr( $path, $start, $end - $start );
		if ( '' === $suffix || Js::length( $suffix ) > Js::length( $path ) ) {
			return $base;
		}
		if ( $suffix === $path ) {
			return '';
		}
		return strlen( $suffix ) < strlen( $base ) && str_ends_with( $base, $suffix )
			? substr( $base, 0, -strlen( $suffix ) )
			: $base;
	}

	private static function extname( mixed $path = JsUndefined::Value ): string {
		$base = self::basename( $path );
		$dot  = strrpos( $base, '.' );
		return false === $dot || 0 === $dot || '..' === $base ? '' : substr( $base, $dot );
	}
}
