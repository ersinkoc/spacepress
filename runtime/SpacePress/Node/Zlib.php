<?php

declare(strict_types=1);

namespace SpacePress\Node;

use SpacePress\Js;
use SpacePress\JsArrayBuffer;
use SpacePress\JsError;
use SpacePress\JsJobs;
use SpacePress\JsObject;
use SpacePress\JsTypedArray;
use SpacePress\JsUndefined;

/** The Buffer-to-Buffer compression and decompression exports of node:zlib. */
final class Zlib {

	private const MAX_OUTPUT = 16 * 1024 * 1024;
	// Bound the temporary output of inflate_add, which has no max-length parameter.
	private const INPUT_CHUNK = 4 * 1024;

	/** @return array<string, mixed> */
	public static function exports(): array {
		$exports = array(
			'constants' => new JsObject(
				array(
					'Z_NO_FLUSH'            => 0,
					'Z_PARTIAL_FLUSH'       => 1,
					'Z_SYNC_FLUSH'          => 2,
					'Z_FULL_FLUSH'          => 3,
					'Z_FINISH'              => 4,
					'Z_BLOCK'               => 5,
					'Z_OK'                  => 0,
					'Z_STREAM_END'          => 1,
					'Z_NEED_DICT'           => 2,
					'Z_ERRNO'               => -1,
					'Z_STREAM_ERROR'        => -2,
					'Z_DATA_ERROR'          => -3,
					'Z_MEM_ERROR'           => -4,
					'Z_BUF_ERROR'           => -5,
					'Z_VERSION_ERROR'       => -6,
					'Z_NO_COMPRESSION'      => 0,
					'Z_BEST_SPEED'          => 1,
					'Z_BEST_COMPRESSION'    => 9,
					'Z_DEFAULT_COMPRESSION' => -1,
					'Z_DEFAULT_STRATEGY'    => 0,
					'Z_FILTERED'            => 1,
					'Z_HUFFMAN_ONLY'        => 2,
					'Z_RLE'                 => 3,
					'Z_FIXED'               => 4,
					'Z_MIN_WINDOWBITS'      => 8,
					'Z_MAX_WINDOWBITS'      => 15,
					'Z_DEFAULT_WINDOWBITS'  => 15,
					'Z_MIN_CHUNK'           => 64,
					'Z_MAX_CHUNK'           => INF,
					'Z_DEFAULT_CHUNK'       => 16384,
					'Z_MIN_MEMLEVEL'        => 1,
					'Z_MAX_MEMLEVEL'        => 9,
					'Z_DEFAULT_MEMLEVEL'    => 8,
					'Z_MIN_LEVEL'           => -1,
					'Z_MAX_LEVEL'           => 9,
					'Z_DEFAULT_LEVEL'       => -1,
				)
			),
			'codes'     => new JsObject(
				array(
					'Z_OK'            => 0,
					'Z_STREAM_END'    => 1,
					'Z_NEED_DICT'     => 2,
					'Z_ERRNO'         => -1,
					'Z_STREAM_ERROR'  => -2,
					'Z_DATA_ERROR'    => -3,
					'Z_MEM_ERROR'     => -4,
					'Z_BUF_ERROR'     => -5,
					'Z_VERSION_ERROR' => -6,
					0                 => 'Z_OK',
					1                 => 'Z_STREAM_END',
					2                 => 'Z_NEED_DICT',
					-1                => 'Z_ERRNO',
					-2                => 'Z_STREAM_ERROR',
					-3                => 'Z_DATA_ERROR',
					-4                => 'Z_MEM_ERROR',
					-5                => 'Z_BUF_ERROR',
					-6                => 'Z_VERSION_ERROR',
				)
			),
		);
		$exports['crc32'] = self::crc32( ... );
		foreach ( array( 'gzip', 'gunzip', 'deflate', 'inflate', 'deflateRaw', 'inflateRaw', 'unzip' ) as $mode ) {
			$exports[ $mode . 'Sync' ] = static fn ( mixed $input = JsUndefined::Value, mixed $options = JsUndefined::Value ): JsTypedArray
				=> Buffer::wrap( self::run( $mode, self::options( $mode, $options ), Buffer::bytes( $input, 'buffer' ) ) );
			$exports[ $mode ]          = static fn ( mixed $input = JsUndefined::Value, mixed $options = JsUndefined::Value, mixed $callback = JsUndefined::Value ): JsUndefined
				=> self::callback( $mode, $input, $options, $callback );
		}
		return $exports;
	}

	private static function crc32( mixed $input = JsUndefined::Value, mixed $value = JsUndefined::Value ): int {
		if ( is_string( $input ) ) {
			$bytes = $input;
		} elseif ( Buffer::isView( $input ) ) {
			$bytes = $input->bytes();
		} else {
			throw JsError::node( 'The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		if ( JsUndefined::Value === $value ) {
			$value = 0;
		}
		if ( ! is_int( $value ) && ! is_float( $value ) ) {
			throw JsError::node( 'The "value" argument must be of type number', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		if ( ! is_finite( (float) $value ) || floor( (float) $value ) !== (float) $value || $value < 0 || $value > 0xFFFFFFFF ) {
			throw JsError::node( 'The value of "value" is out of range', 'RangeError', 'ERR_OUT_OF_RANGE' );
		}
		$crc = ( (int) $value ^ 0xFFFFFFFF ) & 0xFFFFFFFF;
		for ( $index = 0, $length = strlen( $bytes ); $index < $length; ++$index ) {
			$crc ^= ord( $bytes[ $index ] );
			for ( $bit = 0; $bit < 8; ++$bit ) {
				$crc = 0 !== ( $crc & 1 ) ? ( $crc >> 1 ) ^ 0xEDB88320 : $crc >> 1;
			}
		}
		return ( $crc ^ 0xFFFFFFFF ) & 0xFFFFFFFF;
	}

	private static function callback( string $mode, mixed $input, mixed $options, mixed $callback ): JsUndefined {
		if ( $options instanceof \Closure ) {
			$callback = $options;
			$options  = JsUndefined::Value;
		}
		$config = self::options( $mode, $options );
		if ( ! $callback instanceof \Closure ) {
			throw JsError::node( 'The "callback" argument must be of type function', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
		}
		$bytes = Buffer::bytes( $input, 'buffer' );
		JsJobs::enqueue(
			static function () use ( $mode, $bytes, $config, $callback ): void {
				try {
					$result = Buffer::wrap( self::run( $mode, $config, $bytes ) );
				} catch ( JsError $error ) {
					$callback( Js::thrownValue( $error ) );
					return;
				}
				$callback( null, $result );
			}
		);
		return JsUndefined::Value;
	}

	// In Node's validation order. Only forward options understood by the PHP codec.
	private const OPTIONS = array(
		'windowBits'      => array( 'window', 8, 15 ),
		'level'           => array( 'level', -1, 9 ),
		'memLevel'        => array( 'memory', 1, 9 ),
		'strategy'        => array( 'strategy', 0, 4 ),
		'dictionary'      => null,
		'chunkSize'       => array( 'chunk', 64, Buffer::MAX_LENGTH ),
		'flush'           => array( null, 0, 5 ),
		'finishFlush'     => array( 'finish', 0, 5 ),
		'maxOutputLength' => array( 'limit', 1, Buffer::MAX_LENGTH ),
	);

	private static function options( string $mode, mixed $options ): array {
		if ( ! $options instanceof JsObject ) {
			return array();
		}
		$config = array();
		$plain  = null === $options->class && ! $options->hidden;
		$fields = $plain ? array_intersect_key( self::OPTIONS, $options->p ) : self::OPTIONS;
		foreach ( $fields as $name => $spec ) {
			$value = $plain ? $options->p[ $name ] : Js::dynamicGet( $options, $name );
			if ( 'windowBits' === $name ) {
				// DeflateRaw writes back the adjusted window before Node reads it again.
				if ( 'deflateRaw' === $mode ) {
					if ( 8 === $value || 8.0 === $value ) {
						$value = Js::dynamicSet( $options, $name, 9 );
					}
					if ( ! $plain ) {
						$value = Js::dynamicGet( $options, $name );
					}
				}
				// Getters can change between the null, zero and range checks.
				if ( ( Js::isNullish( $value ) || Js::strictEq( $plain ? $value : Js::dynamicGet( $options, $name ), 0 ) )
					&& \in_array( $mode, array( 'inflate', 'gunzip', 'unzip' ), true ) ) {
					continue;
				}
				if ( ! $plain ) {
					$value = Js::dynamicGet( $options, $name );
				}
			}
			if ( JsUndefined::Value === $value ) {
				continue;
			}
			if ( 'dictionary' === $name ) {
				if ( ! $value instanceof JsArrayBuffer && ! Buffer::isView( $value ) ) {
					throw JsError::node( 'The "options.dictionary" property must be an ArrayBuffer or view', 'TypeError', 'ERR_INVALID_ARG_TYPE' );
				}
				$config['dictionary'] = Buffer::bytes( $value, 'options.dictionary' );
				continue;
			}
			[ $key, $min, $max ] = $spec;
			if ( 'window' === $key && 'gzip' === $mode ) {
				$min = 9;
			}
			if ( ! \is_int( $value ) && ! \is_float( $value ) ) {
				throw JsError::node( "The \"options.$name\" property must be of type number", 'TypeError', 'ERR_INVALID_ARG_TYPE' );
			}
			if ( $value < $min || $value > $max ) {
				throw JsError::node( "The value of \"options.$name\" must be between $min and $max", 'RangeError', 'ERR_OUT_OF_RANGE' );
			}
			if ( null !== $key && ! \is_nan( $value ) ) {
				$config[ $key ] = (int) $value;
			}
		}
		return $config;
	}

	/** Bun-style compression takes default options, returns a plain Uint8Array, and reads one gzip member. */
	public static function single_stream( string $mode, string $bytes ): JsTypedArray {
		return JsTypedArray::fromBytes( self::run( $mode, array(), $bytes, false ) );
	}

	private static function run( string $mode, array $options, string $bytes, bool $multiple_members = true ): string {
		if ( ! \extension_loaded( 'zlib' ) ) {
			throw JsError::node( 'node:zlib requires the PHP zlib extension', 'Error', 'Z_STREAM_ERROR' );
		}
		$format = match ( $mode ) {
			'gzip', 'gunzip' => ZLIB_ENCODING_GZIP,
			'deflateRaw', 'inflateRaw' => ZLIB_ENCODING_RAW,
			'unzip' => \str_starts_with( $bytes, "\x1f\x8b" ) ? ZLIB_ENCODING_GZIP : ZLIB_ENCODING_DEFLATE,
			default => ZLIB_ENCODING_DEFLATE,
		};
		$limit  = \min( self::MAX_OUTPUT, $options['limit'] ?? self::MAX_OUTPUT );
		$finish = $options['finish'] ?? ZLIB_FINISH;
		$chunk  = $options['chunk'] ?? 16384;
		unset( $options['limit'], $options['finish'], $options['chunk'] );
		return \in_array( $mode, array( 'gzip', 'deflate', 'deflateRaw' ), true )
			? self::deflate( $bytes, $format, $options, $limit, $finish )
			: self::inflate( $bytes, $format, $options, $limit, $finish, $chunk, $multiple_members );
	}

	private static function deflate( string $bytes, int $format, array $options, int $limit, int $finish ): string {
		$context = @\deflate_init( $format, $options ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- Return zlib errors to JavaScript.
		if ( false === $context ) {
			throw JsError::node( 'Could not initialize compression', 'Error', 'Z_STREAM_ERROR' );
		}
		$result = '';
		$length = \strlen( $bytes );
		for ( $offset = 0; ; $offset += self::INPUT_CHUNK ) {
			$last  = $offset + self::INPUT_CHUNK >= $length;
			$chunk = @\deflate_add( $context, \substr( $bytes, $offset, self::INPUT_CHUNK ), $last ? $finish : ZLIB_NO_FLUSH ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- Return zlib errors to JavaScript.
			if ( false === $chunk ) {
				throw JsError::node( 'Could not compress data', 'Error', 'Z_STREAM_ERROR' );
			}
			if ( 0 === $length && ZLIB_FINISH !== $finish ) {
				// PHP skips an empty non-final write. A buffered byte produces just the
				// wrapper header. Append zlib's empty fixed or stored flush block.
				$chunk = \deflate_add( $context, "\0", ZLIB_NO_FLUSH ) . match ( $finish ) {
					ZLIB_PARTIAL_FLUSH => "\x02",
					ZLIB_SYNC_FLUSH, ZLIB_FULL_FLUSH => "\0\0\0\xff\xff",
					default => '',
				};
			}
			self::append( $result, $chunk, $limit );
			if ( $last ) {
				break;
			}
		}
		if ( ZLIB_ENCODING_GZIP === $format ) {
			// The gzip OS field depends on the zlib build. Node's gzip writes Unix (3).
			$result[9] = "\x03";
		}
		return $result;
	}

	private static function inflate( string $bytes, int $format, array $options, int $limit, int $finish, int $chunk_size, bool $multiple_members ): string {
		unset( $options['level'], $options['memory'], $options['strategy'] );
		$result  = '';
		$offset  = 0;
		$length  = \strlen( $bytes );
		$context = self::inflate_context( $format, $options );
		$block   = ZLIB_BLOCK === $finish;
		$size    = $block ? self::INPUT_CHUNK - 1 : self::INPUT_CHUNK;
		while ( true ) {
			$read_before = \inflate_get_read_len( $context );
			$last        = $offset + $size >= $length;
			$chunk       = @\inflate_add( $context, \substr( $bytes, $offset, $size ), ( $last || $block ) ? $finish : ZLIB_SYNC_FLUSH ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- Return zlib errors to JavaScript.
			$status      = \inflate_get_status( $context );
			if ( false === $chunk ) {
				throw match ( $status ) {
					ZLIB_BUF_ERROR => self::unexpected_end(),
					ZLIB_NEED_DICT => JsError::node( isset( $options['dictionary'] ) ? 'Bad dictionary' : 'Missing dictionary', 'Error', 'Z_NEED_DICT' ),
					default => JsError::node( 'Invalid compressed data', 'Error', 'Z_DATA_ERROR' ),
				};
			}
			self::append( $result, $chunk, $limit );
			$read    = \inflate_get_read_len( $context ) - $read_before;
			$offset += $read;
			if ( ZLIB_STREAM_END === $status ) {
				// gzip accepts multiple members and ignores anything after a zero byte.
				if ( ! $multiple_members || ZLIB_ENCODING_GZIP !== $format || $offset >= $length || "\0" === $bytes[ $offset ] ) {
					return $result;
				}
				$context = self::inflate_context( $format, $options );
			} elseif ( $block ) {
				// Node requests more input when the block exactly fills its output buffer.
				$full = '' !== $chunk && 0 === \strlen( $result ) % $chunk_size;
				if ( 0 === $read || $offset >= $length || ( $read < $size && ! $full ) ) {
					return $result;
				}
				// PHP exposes a block boundary only as a short read. A decoder
				// one byte ahead detects boundaries exactly at the input limit.
				if ( ! $last ) {
					$probe ??= self::inflate_context( $format, $options );
					$start   = \inflate_get_read_len( $probe );
					$ok      = false !== @\inflate_add( $probe, \substr( $bytes, $start, $offset + 1 - $start ), ZLIB_BLOCK ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- The primary decoder handles errors.
					if ( ! $full && $ok && \inflate_get_read_len( $probe ) === $offset ) {
						return $result;
					}
				}
			} elseif ( $last && ZLIB_FINISH !== $finish ) {
				return $result;
			} elseif ( $last || 0 === $read ) {
				throw self::unexpected_end();
			}
		}
	}

	private static function inflate_context( int $format, array $options ): \InflateContext {
		$context = @\inflate_init( $format, $options ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- Return zlib errors to JavaScript.
		if ( false === $context ) {
			throw JsError::node( 'Could not initialize decompression', 'Error', 'Z_STREAM_ERROR' );
		}
		return $context;
	}

	private static function append( string &$result, string $chunk, int $limit ): void {
		if ( \strlen( $result ) + \strlen( $chunk ) > $limit ) {
			throw JsError::node( "Cannot create a Buffer larger than $limit bytes", 'RangeError', 'ERR_BUFFER_TOO_LARGE' );
		}
		$result .= $chunk;
	}

	private static function unexpected_end(): JsError {
		return JsError::node( 'unexpected end of file', 'Error', 'Z_BUF_ERROR' );
	}
}
