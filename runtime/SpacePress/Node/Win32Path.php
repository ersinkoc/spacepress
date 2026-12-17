<?php
declare(strict_types=1);
namespace SpacePress\Node;

use SpacePress\Js;
use SpacePress\JsArray;
use SpacePress\JsError;
use SpacePress\JsObject;
use SpacePress\JsUndefined;

/** Platform-independent implementation of Node's path.win32 string operations. */
final class Win32Path {
	public static function exports(): array {
		$to_namespaced = self::to_namespaced( ... );
		return array(
			'normalize'        => self::normalize( ... ),
			'join'             => self::join( ... ),
			'resolve'          => self::resolve( ... ),
			'relative'         => self::relative( ... ),
			'dirname'          => self::dirname( ... ),
			'basename'         => self::basename( ... ),
			'extname'          => self::extname( ... ),
			'parse'            => self::parse( ... ),
			'format'           => self::format( ... ),
			'isAbsolute'       => static fn ( mixed $path = JsUndefined::Value ): bool => self::root( self::string( $path ) )['absolute'],
			'toNamespacedPath' => $to_namespaced,
			'_makeLong'        => $to_namespaced,
			'sep'              => '\\',
			'delimiter'        => ';',
			'win32'            => Module::get( 'path.win32' ),
			'posix'            => Module::get( 'path' ),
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
		$result = array(
			'device'   => '',
			'end'      => 0,
			'absolute' => false,
			'unc'      => false,
		);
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
				if ( ( '?' === $server || '.' === $server ) && $at < $length ) {
					$result['device'] = '\\\\' . $server;
					$result['end']    = 4;
					return $result;
				}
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

	/** The root used by dirname/parse includes a device namespace's first component. */
	private static function structural_root_end( string $path, array $root ): int {
		if ( '\\\\?' === $root['device'] || '\\\\.' === $root['device'] ) {
			$length = strlen( $path );
			for ( $at = 4; $at < $length; ++$at ) {
				if ( self::separator( $path[ $at ] ) ) {
					return $at + 1;
				}
			}
			return $length;
		}
		return $root['unc'] && isset( $path[ $root['end'] ] ) && self::separator( $path[ $root['end'] ] )
			? $root['end'] + 1
			: $root['end'];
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
		$result = $root['device'] . ( $root['absolute'] ? '\\' : '' ) . $tail;
		if ( ! $root['absolute'] && '' === $root['device'] && strlen( $result ) >= 2 && ctype_alpha( $result[0] ) && ':' === $result[1] ) {
			return '.\\' . $result;
		}
		if ( ! $root['absolute'] && '' === $root['device'] && str_contains( $path, ':' ) ) {
			for ( $at = strpos( $path, ':' ); false !== $at; $at = strpos( $path, ':', $at + 1 ) ) {
				if ( strlen( $path ) - 1 === $at || self::separator( $path[ $at + 1 ] ) ) {
					return '.\\' . $result;
				}
			}
		}
		return $result;
	}

	private static function join( mixed ...$paths ): string {
		$paths = array_map( self::string( ... ), $paths );
		$paths = array_values( array_filter( $paths, static fn ( string $path ): bool => '' !== $path ) );
		if ( ! $paths ) {
			return '.';
		}
		$joined = implode( '\\', $paths );
		$first  = $paths[0];
		$unc    = strlen( $first ) > 2 && self::separator( $first[0] ) && self::separator( $first[1] ) && ! self::separator( $first[2] );
		if ( ! $unc && self::separator( $joined[0] ) ) {
			$joined = '\\' . ltrim( $joined, '\\\\/' );
		}
		return self::normalize( $joined );
	}

	private static function resolve( mixed ...$paths ): string {
		$device   = '';
		$tail     = '';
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
		$root     = self::root( $path );
		$root_end = self::structural_root_end( $path, $root );
		$end      = strlen( $path );
		while ( $end > $root_end && self::separator( $path[ $end - 1 ] ) ) {
			--$end;
		}
		if ( $root['unc'] && $end <= $root_end ) {
			return $path;
		}
		for ( $i = $end - 1; $i >= $root_end; --$i ) {
			if ( ! self::separator( $path[ $i ] ) ) {
				continue;
			}
			if ( $root['unc'] && $i === $root_end ) {
				return substr( $path, 0, $i + 1 );
			}
			return 0 === $i ? $path[0] : substr( $path, 0, $i );
		}
		return $root_end > 0 ? substr( $path, 0, $root_end ) : '.';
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
		$base      = substr( $path, $start, $end - $start );
		$trimmed   = rtrim( $path, '\\\\/' );
		$backslash = strrpos( $trimmed, '\\' );
		$slash     = strrpos( $trimmed, '/' );
		$separator = false === $backslash ? $slash : ( false === $slash ? $backslash : max( $backslash, $slash ) );
		if ( '' === $suffix || Js::length( $suffix ) > Js::length( $path ) ) {
			return $base;
		}
		if ( $suffix === $path ) {
			return '';
		}
		if ( strlen( $suffix ) < strlen( $base ) && str_ends_with( $base, $suffix ) ) {
			return substr( $base, 0, -strlen( $suffix ) );
		}
		return str_ends_with( $suffix, $base ) && strlen( $suffix ) > strlen( $base )
			? substr( $path, false === $separator ? $start : $separator + 1 )
			: $base;
	}

	private static function extname( mixed $path = JsUndefined::Value ): string {
		$base = self::basename( $path );
		$dot  = strrpos( $base, '.' );
		return false === $dot || 0 === $dot || '..' === $base ? '' : substr( $base, $dot );
	}

	private static function parse( mixed $path = JsUndefined::Value ): JsObject {
		$path = self::string( $path );
		if ( '' === $path ) {
			return new JsObject(
				array(
					'root' => '',
					'dir'  => '',
					'base' => '',
					'ext'  => '',
					'name' => '',
				)
			);
		}
		$root_info        = self::root( $path );
		$root_end         = self::structural_root_end( $path, $root_info );
		$root             = substr( $path, 0, $root_end );
		$root_only        = $root_info['unc'] && strlen( rtrim( $path, '\\\\/' ) ) <= $root_info['end'];
		$base             = $root_only ? '' : self::basename( $path );
		$ext              = self::extname( $path );
		$dir              = $root_only ? $root : self::dirname( $path );
		$without_trailing = rtrim( $path, '\\\\/' );
		if ( '.' === $dir && ! str_contains( $without_trailing, '\\' ) && ! str_contains( $without_trailing, '/' ) ) {
			$dir = '';
		}
		return new JsObject(
			array(
				'root' => $root,
				'dir'  => $dir,
				'base' => $base,
				'ext'  => $ext,
				'name' => '' === $ext ? $base : substr( $base, 0, -strlen( $ext ) ),
			)
		);
	}

	private static function format( mixed $path = JsUndefined::Value ): string {
		if ( ! is_object( $path ) || $path instanceof JsArray || 'object' !== Js::typeOf( $path ) ) {
			throw JsError::node( 'The "pathObject" argument must be of type object', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		$directory = Js::dynamicGet( $path, 'dir' );
		if ( ! Js::truthy( $directory ) ) {
			$directory = Js::dynamicGet( $path, 'root' );
		}
		$base = Js::dynamicGet( $path, 'base' );
		if ( ! Js::truthy( $base ) ) {
			$name = Js::dynamicGet( $path, 'name' );
			$base = Js::truthy( $name ) ? Js::str( $name ) : '';
			$ext  = Js::dynamicGet( $path, 'ext' );
			if ( Js::truthy( $ext ) ) {
				$first = is_string( $ext ) ? $ext[0] : Js::dynamicGet( $ext, 0 );
				$base .= ( '.' === $first ? '' : '.' ) . Js::str( $ext );
			}
		}
		if ( ! Js::truthy( $directory ) ) {
			return Js::str( $base );
		}
		$separator = Js::strictEq( $directory, Js::dynamicGet( $path, 'root' ) ) ? '' : '\\';
		return Js::str( $directory ) . $separator . Js::str( $base );
	}

	private static function to_namespaced( mixed $path = JsUndefined::Value ): mixed {
		if ( ! is_string( $path ) || '' === $path ) {
			return $path;
		}
		$resolved = self::resolve( $path );
		if ( str_starts_with( $resolved, '\\\\' ) ) {
			if ( isset( $resolved[2] ) && '?' !== $resolved[2] && '.' !== $resolved[2] ) {
				return '\\\\?\\UNC\\' . substr( $resolved, 2 );
			}
			return $resolved;
		}
		if ( strlen( $resolved ) >= 3 && ctype_alpha( $resolved[0] ) && ':' === $resolved[1] && '\\' === $resolved[2] ) {
			return '\\\\?\\' . $resolved;
		}
		return $resolved;
	}
}
