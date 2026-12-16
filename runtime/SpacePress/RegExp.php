<?php

declare(strict_types=1);

namespace SpacePress;

/**
 * A JavaScript RegExp, translated to a PCRE pattern per instance.
 *
 * PCRE always runs in UTF mode, so offsets are UTF-8 byte offsets internally and
 * `.`/classes consume whole code points. JS semantics kept explicitly: ASCII-only
 * \d \w \b, JS \s, `.` excluding JS line terminators, `$` only at the very end
 * (without m), `[]`/`[^]`, and backreferences to unset groups matching empty.
 */
final class RegExp implements \Stringable {

	private const LINE_TERMINATORS = '\n\r\x{2028}\x{2029}';
	private const WORD             = 'A-Za-z0-9_';

	public readonly string $source;
	public readonly string $flags;
	public readonly bool $global;
	public readonly bool $sticky;
	public mixed $lastIndex = 0; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.PropertyNotSnakeCase -- Preserve the existing PHP property name.
	/** The compiled PCRE pattern, including delimiters and modifiers. */
	public readonly string $pattern;
	private readonly string $anchoredPattern; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.PropertyNotSnakeCase -- Preserve the existing PHP property name.
	private bool $has_named_capture = false;
	private bool $non_boundary      = false;
	private int $groupCount         = 0; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.PropertyNotSnakeCase -- Preserve the existing PHP property name.

	// translation state
	private string $src;
	private int $pos;
	private bool $dotAll; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.PropertyNotSnakeCase -- Preserve the existing PHP property name.
	private bool $multiline;
	private bool $unicode;
	private bool $ignore_case;
	/** These atoms can consume a surrogate half or distinguish it from a UTF-8 stand-in. */
	private bool $requiresUnicodeOnAstral = false; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.PropertyNotSnakeCase -- Preserve the existing PHP property name.

	public function __construct( string $source, string $flags = '' ) {
		$chars = str_split( $flags );
		foreach ( $chars as $f ) {
			if ( 'd' === $f || 'v' === $f ) {
				throw new JsError( "RegExp flag '$f' is not supported", 'SyntaxError' );
			}
			if ( ! in_array( $f, array( 'g', 'i', 'm', 's', 'u', 'y' ), true ) ) {
				throw new JsError( "Invalid regular expression flags '$flags'", 'SyntaxError' );
			}
		}
		if ( count( array_unique( $chars ) ) !== count( $chars ) ) {
			throw new JsError( "Invalid regular expression flags '$flags'", 'SyntaxError' );
		}
		$order = array_flip( array( 'd', 'g', 'i', 'm', 's', 'u', 'v', 'y' ) );
		usort( $chars, static fn ( $a, $b ) => $order[ $a ] <=> $order[ $b ] );

		$this->source      = self::escape_source( $source );
		$this->flags       = implode( '', $chars );
		$this->global      = in_array( 'g', $chars, true );
		$this->sticky      = in_array( 'y', $chars, true );
		$this->dotAll      = in_array( 's', $chars, true ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		$this->multiline   = in_array( 'm', $chars, true );
		$this->unicode     = in_array( 'u', $chars, true );
		$this->ignore_case = in_array( 'i', $chars, true );

		if ( ! $this->unicode && preg_match( '/[\\x{10000}-\\x{10FFFF}]/u', $source ) === 1 ) {
			throw new JsError( 'Astral regex literals require Unicode mode; add the u flag', 'SyntaxError' );
		}
		$this->check_capture_contract( $source );
		$this->src             = $source;
		$this->pos             = 0;
		$body                  = $this->translate();
		$this->pattern         = '/' . $body . '/u' . ( in_array( 'i', $chars, true ) ? 'i' : '' );
		$this->anchoredPattern = $this->pattern . 'A'; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.

		set_error_handler( static fn () => true );
		try {
			$ok = preg_match( $this->pattern, '' ) !== false;
		} finally {
			restore_error_handler();
		}
		if ( ! $ok ) {
			throw new JsError( "Invalid regular expression: /$source/{$this->flags}: " . preg_last_error_msg(), 'SyntaxError' );
		}
	}

	/** Persist source and observable state; regenerate translation caches when restoring. */
	public function __serialize(): array {
		return array(
			'source'    => $this->src,
			'flags'     => $this->flags,
			'lastIndex' => $this->lastIndex, // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		);
	}

	public function __unserialize( array $data ): void {
		$this->__construct( $data['source'], $data['flags'] );
		$this->lastIndex = $data['lastIndex']; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
	}

	private static function escape_source( string $source ): string {
		if ( '' === $source ) {
			return '(?:)'; }
		$out      = '';
		$escaped  = false;
		$in_class = false;
		foreach ( mb_str_split( $source, 1, 'UTF-8' ) as $char ) {
			$line = match ( $char ) {
				"\n" => '\\n', "\r" => '\\r', "\u{2028}" => '\\u2028', "\u{2029}" => '\\u2029', default => null,
			};
			if ( null !== $line ) {
				if ( $escaped ) {
					$out = substr( $out, 0, -1 ); }
				$out    .= $line;
				$escaped = false;
				continue;
			}
			if ( ! $escaped ) {
				if ( '[' === $char ) {
					$in_class = true; } elseif ( ']' === $char ) {
					$in_class = false; } elseif ( '/' === $char && ! $in_class ) {
						$out .= '\\'; }
			}
			$out    .= $char;
			$escaped = '\\' === $char && ! $escaped;
		}
		return $out;
	}

	public function __toString(): string {
		return '/' . $this->source . '/' . $this->flags;
	}

	public function test( string $s ): bool {
		return $this->execMatch( $s ) !== null;
	}

	/** Stateful RegExpBuiltinExec, shared by test and exec. Empty matches keep lastIndex. */
	public function execMatch( string $s ): ?array {
		$stateful = $this->global || $this->sticky;
		$index    = $this->lastIndex; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		$index    = is_int( $index ) ? $index : Js::toInteger( Js::toNumber( $index ) );
		$offset   = 0;
		$between  = false;
		if ( $stateful && $index > 0 ) {
			$offset = Js::byte_offset( $s, $index, $between );
			if ( null === $offset ) {
				$this->lastIndex = 0; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
				return null;
			}
		}
		if ( ! $this->unicode && $this->requiresUnicodeOnAstral && preg_match( '/[\x{10000}-\x{10FFFF}]/u', $s ) === 1 ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			throw new JsError( 'This RegExp on astral text requires the u flag', 'RangeError' );
		}
		if ( $between && ! $this->unicode ) {
			$match = $this->inside_pair( $offset );
			if ( null !== $match || $this->sticky ) {
				$this->lastIndex = null === $match ? 0 : (int) $index; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- JavaScript state.
				return $match;
			}
			$offset += 4;
		}
		$match = $this->matchAt( $s, $offset, $this->sticky );
		// Only \B can become true inside a pair after failing at its start.
		if ( $this->non_boundary && ! $this->unicode && ! $this->sticky
			&& preg_match( '/[\xf0-\xf4]/', $s, $pair, PREG_OFFSET_CAPTURE, $offset )
			&& $pair[0][1] < ( $match[0] ?? strlen( $s ) ) ) {
			$match = $this->inside_pair( $pair[0][1] ) ?? $match;
		}
		if ( $stateful ) {
			$this->lastIndex = null === $match ? 0 : Js::length( substr( $s, 0, $match[1] ) ) + (int) ( $match[4] ?? false ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- JavaScript state.
		}
		return $match;
	}

	public function hasNamedGroups(): bool {
		return $this->has_named_capture;
	}

	/**
	 * SpacePress match at or after byte offset $offset.
	 *
	 * @return ?array{int, int, list<?string>, array<string, ?string>} [start, end, groups, named groups]
	 */
	public function matchAt( string $s, int $offset, bool $anchored = false ): ?array {
		$r = preg_match( $anchored ? $this->anchoredPattern : $this->pattern, $s, $m, PREG_OFFSET_CAPTURE | PREG_UNMATCHED_AS_NULL, $offset ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		if ( false === $r ) {
			throw new JsError( 'RegExp execution failed: ' . preg_last_error_msg() );
		}
		if ( 0 === $r ) {
			return null;
		}
		$groups = array();
		$named  = array();
		foreach ( $m as $k => [$text] ) {
			if ( is_int( $k ) && $k > 0 ) {
				$groups[] = $text;
			} elseif ( is_string( $k ) ) {
				$named[ $k ] = $text;
			}
		}
		// PCRE omits trailing unset groups; JS reports them as undefined.
		for ( $i = count( $groups ); $i < $this->groupCount; $i++ ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			$groups[] = null;
		}

		return array( $m[0][1], $m[0][1] + strlen( $m[0][0] ), $groups, $named );
	}

	/**
	 * All matches left to right; empty matches advance one code point, or one UTF-16 unit without
	 * the u flag, as in JS. Without it, JS also tries the position between a surrogate pair's two
	 * halves, including where PCRE finds no match at the character's start (see inside_pair()).
	 *
	 * @return list<array{0: int, 1: int, 2: list<?string>, 3: array<string, ?string>, 4?: true}>
	 */
	public function matchAll( string $s ): array {
		$astral = ! $this->unicode && preg_match( '/[\xf0-\xf4]/', $s );
		if ( $astral && $this->requiresUnicodeOnAstral ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			throw new JsError( 'Dots, complemented shorthands, character classes, lookarounds and surrogate or astral literals on text outside the Basic Multilingual Plane (an emoji, say) require Unicode mode; add the u flag', 'RangeError' );
		}
		$inside = $astral ? $this->inside_pair( 0 ) : null;
		$out    = array();
		$offset = 0;
		$size   = strlen( $s );
		while ( $offset <= $size ) {
			$m = $this->matchAt( $s, $offset, $this->sticky );
			if ( null === $m && $this->sticky ) {
				break;
			}
			if ( null !== $inside && $this->non_boundary ) {
				$until = $m[0] ?? $size;
				for ( $scan = $offset; $scan < $until; ++$scan ) {
					if ( ord( $s[ $scan ] ) >= 0xF0 ) {
						$out[] = array( $scan, $scan, $inside[2], $inside[3], true );
					}
				}
			}
			if ( null === $m ) {
				break;
			}
			$out[]  = $m;
			$offset = $m[1];
			if ( $offset === $m[0] ) {
				$step = Js::charLenAt( $s, $offset );
				if ( 4 === $step && ! $this->unicode ) {
					if ( null !== $inside ) {
						$out[] = array( $offset, $offset, $inside[2], $inside[3], true );
					} elseif ( $this->sticky ) {
						break;
					}
				}
				$offset += $step;
			}
		}

		return $out;
	}

	/**
	 * After the astral guard, neither half can be consumed. Only anchors and word
	 * boundaries can observe them. Two non-word, non-newline scalars outside the
	 * BMP give the same empty captures at every interior position, without
	 * colliding with any supported literal. The fifth field adds one UTF-16 unit.
	 */
	private function inside_pair( int $pos ): ?array {
		$m = $this->matchAt( "\u{10000}\u{10000}", 4, true );
		return null === $m ? null : array( $pos, $pos, $m[2], $m[3], true );
	}

	// ---------------------------------------------------------------- translation

	private function check_capture_contract( string $source ): void {
		$stack    = array();
		$captures = 0;
		$in_class = false;
		for ( $i = 0, $length = strlen( $source ); $i < $length; $i++ ) {
			$c = $source[ $i ];
			if ( '\\' === $c ) {
				$kind = $source[ ++$i ] ?? '';
				if ( $this->unicode && in_array( $kind, array( 'u', 'p', 'P' ), true ) && ( $source[ $i + 1 ] ?? '' ) === '{' ) {
					$end = strpos( $source, '}', $i + 2 );
					if ( false !== $end ) {
						$i = $end; }
				}
				continue;
			}
			if ( '[' === $c ) {
				$in_class = true;
				continue; }
			if ( ']' === $c ) {
				$in_class = false;
				continue; }
			if ( $in_class ) {
				continue; }
			$quantifier = in_array( $c, array( '*', '+', '?' ), true );
			if ( '{' === $c && preg_match( '/\G[0-9]+(?:,[0-9]*)?\}/A', $source, $bound, 0, $i + 1 ) ) {
				$i         += strlen( $bound[0] );
				$quantifier = true;
			}
			$next = $source[ $i + 1 ] ?? '';
			if ( $quantifier && ( in_array( $next, array( '*', '+', '{' ), true )
				|| '?' === $next && in_array( $source[ $i + 2 ] ?? '', array( '*', '+', '?', '{' ), true ) ) ) {
				throw new JsError( 'This RegExp quantifier sequence is not supported', 'SyntaxError' );
			}
			if ( '(' === $c ) {
				$tail    = substr( $source, $i + 1 );
				$special = str_starts_with( $tail, '?' );
				$named   = str_starts_with( $tail, '?<' ) && ! str_starts_with( $tail, '?<=' ) && ! str_starts_with( $tail, '?<!' );
				if ( str_starts_with( $tail, '*' ) || $special && ! $named && ! preg_match( '/^\?(?::|=|!|<=|<!)/', $tail ) ) {
					throw new JsError( 'This regex group syntax is not supported', 'SyntaxError' );
				}
				if ( $named ) {
					if ( preg_match( '/^\?<([A-Za-z_$][\w$]*)>/', $tail, $group ) && str_contains( $group[1], '$' ) ) {
						throw new JsError( "Group name '{$group[1]}' is not supported", 'SyntaxError' );
					}
					$this->has_named_capture = true;
				} elseif ( $special && ! str_starts_with( $tail, '?:' ) ) {
					$this->requiresUnicodeOnAstral = true; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
				}
				$stack[] = array( $captures, $i );
				if ( ! $special || $named ) {
					++$captures; }
			} elseif ( ')' === $c && array() !== $stack ) {
				[$before, $start] = array_pop( $stack );
				if ( $captures > $before && in_array( substr( $source, $start + 1, 3 ), array( '?<=', '?<!' ), true ) ) {
					throw new JsError( 'Capturing lookbehind is not supported', 'SyntaxError' );
				}
				if ( $captures > $before && in_array( $source[ $i + 1 ] ?? '', array( '*', '+', '{' ), true ) ) {
					throw new JsError( 'Repeated regex groups containing captures are not supported', 'SyntaxError' );
				}
				if ( $captures > $before && ( $source[ $i + 1 ] ?? '' ) === '?' ) {
					$body = substr( $source, $start + 1, $i - $start - 1 );
					if ( ! $this->consuming_group_body( $body ) ) {
						throw new JsError( 'Optional regex groups containing captures must have a nonempty body', 'SyntaxError' );
					}
				}
				if ( $captures === $before && in_array( $source[ $i + 1 ] ?? '', array( '*', '+', '?', '{' ), true ) ) {
					$body = substr( $source, $start + 1, $i - $start - 1 );
					if ( ! $this->consuming_group_body( $body ) ) {
						throw new JsError( 'Quantified regex groups must have a provably nonempty body', 'SyntaxError' );
					}
				}
			}
		}
		$this->groupCount = $captures; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
	}

	private function consuming_group_body( string $body ): bool {
		if ( str_starts_with( $body, '?<' ) ) {
			$body = substr( $body, strpos( $body, '>' ) + 1 ); } elseif ( str_starts_with( $body, '?:' ) ) {
			$body = substr( $body, 2 ); }
			$in_class = false;
			for ( $i = 0, $n = strlen( $body ); $i < $n; $i++ ) {
				$c = $body[ $i ];
				if ( '\\' === $c ) {
					$next = $body[ ++$i ] ?? '';
					if ( ! $in_class && ( '' !== $next && str_contains( 'bBk123456789', $next ) ) ) {
						return false; }
				} elseif ( '[' === $c ) {
					$in_class = true; } elseif ( ']' === $c ) {
								$in_class = false; } elseif ( ! $in_class && ( '^' === $c || '$' === $c ) ) {
						return false; } elseif ( ! $in_class && '(' === $c && preg_match( '/^\(\?(?:[=!]|<[=!])/', substr( $body, $i ) ) ) {
									return false; }
			}
			$probe      = clone $this;
			$probe->src = $body;
			$probe->pos = 0;
			$pattern    = '/' . $probe->translate() . '/u';
			set_error_handler( static fn () => true );
			try {
				return preg_match( $pattern, '' ) === 0; } finally {
						restore_error_handler(); }
	}

	private function translate(): string {
		$out = '';
		$len = strlen( $this->src );
		while ( $this->pos < $len ) {
			$c = $this->src[ $this->pos++ ];
			if ( '.' === $c ) {
				$this->requiresUnicodeOnAstral = true; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			}
			$out .= match ( $c ) {
				'\\' => $this->escape( false ),
				'[' => $this->char_class(),
				'.' => $this->dotAll ? '(?s:.)' : '[^' . self::LINE_TERMINATORS . ']', // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
				'^' => $this->multiline ? '(?<![^' . self::LINE_TERMINATORS . '])' : '^',
				'$' => $this->multiline ? '(?![^' . self::LINE_TERMINATORS . '])' : '\z',
				'/' => '\/',
				'{' => $this->quantifier_open(),
				'}' => $this->unicode ? throw new JsError( 'Unmatched regular expression brace', 'SyntaxError' ) : '\\}',
				']' => $this->unicode ? throw new JsError( 'Unmatched regular expression bracket', 'SyntaxError' ) : '\\]',
				default => $c,
			};
		}

		return $out;
	}

	private function quantifier_open(): string {
		if ( preg_match( '/\\G[0-9]+(?:,[0-9]*)?\\}/A', $this->src, $match, 0, $this->pos ) ) {
			$this->pos += strlen( $match[0] );
			return '{' . $match[0];
		}
		if ( $this->unicode ) {
			throw new JsError( 'Invalid regular expression quantifier', 'SyntaxError' );
		}
		return '\\{';
	}

	/** Escape sequence after a backslash. Inside a class, returns a class-body fragment. */
	private function escape( bool $in_class ): string {
		if ( $this->pos >= strlen( $this->src ) ) {
			throw new JsError( 'Trailing regular expression escape', 'SyntaxError' ); }
		$c = $this->src[ $this->pos++ ];
		if ( in_array( $c, array( 'D', 'W', 'S' ), true ) ) {
			$this->requiresUnicodeOnAstral = true; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		}

		switch ( $c ) {
			case 'd':
				return $in_class ? '0-9' : '[0-9]';
			case 'D':
				return $in_class ? "\0D" : '[^0-9]';
			case 'w':
				return $in_class ? self::WORD : '[' . self::WORD . ']';
			case 'W':
				return $in_class ? "\0W" : '[^' . self::WORD . ']';
			case 's':
				return $in_class ? Js::WS : '[' . Js::WS . ']';
			case 'S':
				return $in_class ? "\0S" : '[^' . Js::WS . ']';
			case 'b':
				return $in_class ? '\x{8}' : '(?:(?<=[' . self::WORD . '])(?![' . self::WORD . '])|(?<![' . self::WORD . '])(?=[' . self::WORD . ']))';
			case 'B':
				$this->non_boundary = true;
				if ( $this->unicode && $in_class ) {
					throw new JsError( 'Invalid Unicode class escape', 'SyntaxError' ); }
				return $in_class ? 'B' : '(?:(?<=[' . self::WORD . '])(?=[' . self::WORD . '])|(?<![' . self::WORD . '])(?![' . self::WORD . ']))';
			case 'n':
			case 'r':
			case 't':
			case 'f':
				return '\\' . $c;
			case 'v':
				return '\x{b}';
			case 'c':
				$l = $this->src[ $this->pos ] ?? '';
				if ( preg_match( '/^[A-Za-z]$/D', $l ) || ( ! $this->unicode && $in_class && ( '_' === $l || preg_match( '/^[0-9]$/D', $l ) ) ) ) {
					++$this->pos;

					return sprintf( '\x{%x}', ord( $l ) % 32 );
				}

				throw new JsError( 'Unsupported regular expression control escape', 'SyntaxError' );
			case 'x':
				if ( preg_match( '/\G[0-9A-Fa-f]{2}/A', $this->src, $m, 0, $this->pos ) ) {
					$this->pos += 2;

					return '\x{' . $m[0] . '}';
				}

				if ( $this->unicode ) {
					throw new JsError( 'Invalid Unicode hex escape', 'SyntaxError' ); }
				return 'x';
			case 'u':
				return $this->unicode_escape( $in_class );
			case 'k':
				if ( ! $this->unicode && ! $this->has_named_capture ) {
					return 'k'; }
				if ( $in_class ) {
					throw new JsError( 'Invalid class escape \k', 'SyntaxError' ); }
				if ( preg_match( '/\G<([^>]+)>/A', $this->src, $m, 0, $this->pos ) ) {
					$this->pos += strlen( $m[0] );

					return "(?:\\k<{$m[1]}>|(?(<{$m[1]}>)(?!)))";
				}

				throw new JsError( 'Invalid named reference', 'SyntaxError' );
			case 'p':
			case 'P':
				if ( $this->unicode ) {
					return $this->unicode_property_escape( $c );
				}
				return $c;
		}
		if ( '0' === $c && ! ctype_digit( $this->src[ $this->pos ] ?? '' ) ) {
			return '\x{0}';
		}
		if ( ctype_digit( $c ) ) {
			preg_match( '/\G\d*/A', $this->src, $m, 0, $this->pos );
			$n = (int) ( $c . $m[0] );
			if ( '0' !== $c && ! $in_class && $n <= $this->groupCount ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
				$this->pos += strlen( $m[0] );

				return "(?:\\g{{$n}}|(?({$n})(?!)))";
			}
			if ( $this->unicode ) {
				throw new JsError( "Invalid escape '\\$c'", 'SyntaxError' );
			}
			if ( $c >= '8' ) {
				return $c; // legacy identity escape
			}
			// Legacy octal escape: up to three octal digits, value <= 0377.
			preg_match( '/\G[0-7]{0,2}/A', $this->src, $o, 0, $this->pos );
			$oct = $c . $o[0];
			if ( octdec( $oct ) > 0377 ) {
				$oct = substr( $oct, 0, 2 );
			}
			$this->pos += strlen( $oct ) - 1;

			return sprintf( '\x{%x}', octdec( $oct ) );
		}
		if ( ctype_alnum( $c ) ) {
			if ( $this->unicode ) {
				throw new JsError( "Invalid escape '\\$c'", 'SyntaxError' );
			}

			return $c; // legacy identity escape
		}

		if ( $this->unicode && ! str_contains( '^$\\.*+?()[]{}|/', $c ) && ! ( $in_class && '-' === $c ) ) {
			throw new JsError( 'Invalid Unicode identity escape', 'SyntaxError' );
		}

		// Punctuation (and any UTF-8 lead byte): keep it literal.
		if ( ord( $c ) >= 0x80 ) {
			--$this->pos;
			$len        = Js::charLenAt( $this->src, $this->pos );
			$ch         = substr( $this->src, $this->pos, $len );
			$this->pos += $len;

			return $ch;
		}

		return '\\' . $c;
	}

	/**
	 * Translate a JS Unicode property escape (\p{...} / \P{...}) to PCRE2 syntax.
	 * Validates ECMA-262 General_Category, Script, Script_Extensions, and Binary
	 * property names so PCRE2-only shorthands (like Xan, L&, or bare scripts) are
	 * rejected with SyntaxError just like V8/Node.
	 */
	private function unicode_property_escape( string $kind ): string {
		if ( ! preg_match( '/\G\{([^}]+)\}/A', $this->src, $m, 0, $this->pos ) ) {
			throw new JsError( 'Invalid Unicode property escape', 'SyntaxError' );
		}
		$this->pos += strlen( $m[0] );
		$spec       = $m[1];
		if ( '' === $spec || ! preg_match( '/^[A-Za-z0-9_=]+$/D', $spec ) ) {
			throw new JsError( "Invalid Unicode property name '$spec'", 'SyntaxError' );
		}

		static $gc_map = array(
			'C'                     => 'C',
			'Other'                 => 'C',
			'Cc'                    => 'Cc',
			'Control'               => 'Cc',
			'cntrl'                 => 'Cc',
			'Cf'                    => 'Cf',
			'Format'                => 'Cf',
			'Cn'                    => 'Cn',
			'Unassigned'            => 'Cn',
			'Co'                    => 'Co',
			'Private_Use'           => 'Co',
			'Cs'                    => 'Cs',
			'Surrogate'             => 'Cs',
			'L'                     => 'L',
			'Letter'                => 'L',
			'LC'                    => 'LC',
			'Cased_Letter'          => 'LC',
			'Ll'                    => 'Ll',
			'Lowercase_Letter'      => 'Ll',
			'Lm'                    => 'Lm',
			'Modifier_Letter'       => 'Lm',
			'Lo'                    => 'Lo',
			'Other_Letter'          => 'Lo',
			'Lt'                    => 'Lt',
			'Titlecase_Letter'      => 'Lt',
			'Lu'                    => 'Lu',
			'Uppercase_Letter'      => 'Lu',
			'M'                     => 'M',
			'Mark'                  => 'M',
			'Combining_Mark'        => 'M',
			'Mc'                    => 'Mc',
			'Spacing_Mark'          => 'Mc',
			'Me'                    => 'Me',
			'Enclosing_Mark'        => 'Me',
			'Mn'                    => 'Mn',
			'Nonspacing_Mark'       => 'Mn',
			'N'                     => 'N',
			'Number'                => 'N',
			'Nd'                    => 'Nd',
			'Decimal_Number'        => 'Nd',
			'digit'                 => 'Nd',
			'Nl'                    => 'Nl',
			'Letter_Number'         => 'Nl',
			'No'                    => 'No',
			'Other_Number'          => 'No',
			'P'                     => 'P',
			'Punctuation'           => 'P',
			'punct'                 => 'P',
			'Pc'                    => 'Pc',
			'Connector_Punctuation' => 'Pc',
			'Pd'                    => 'Pd',
			'Dash_Punctuation'      => 'Pd',
			'Pe'                    => 'Pe',
			'Close_Punctuation'     => 'Pe',
			'Pf'                    => 'Pf',
			'Final_Punctuation'     => 'Pf',
			'Pi'                    => 'Pi',
			'Initial_Punctuation'   => 'Pi',
			'Po'                    => 'Po',
			'Other_Punctuation'     => 'Po',
			'Ps'                    => 'Ps',
			'Open_Punctuation'      => 'Ps',
			'S'                     => 'S',
			'Symbol'                => 'S',
			'Sc'                    => 'Sc',
			'Currency_Symbol'       => 'Sc',
			'Sk'                    => 'Sk',
			'Modifier_Symbol'       => 'Sk',
			'Sm'                    => 'Sm',
			'Math_Symbol'           => 'Sm',
			'So'                    => 'So',
			'Other_Symbol'          => 'So',
			'Z'                     => 'Z',
			'Separator'             => 'Z',
			'Zl'                    => 'Zl',
			'Line_Separator'        => 'Zl',
			'Zp'                    => 'Zp',
			'Paragraph_Separator'   => 'Zp',
			'Zs'                    => 'Zs',
			'Space_Separator'       => 'Zs',
		);

		static $binary_props = array(
			'ASCII'                        => true,
			'ASCII_Hex_Digit'              => true,
			'AHex'                         => true,
			'Alphabetic'                   => true,
			'Alpha'                        => true,
			'Any'                          => true,
			'Bidi_Control'                 => true,
			'Bidi_C'                       => true,
			'Bidi_Mirrored'                => true,
			'Bidi_M'                       => true,
			'Case_Ignorable'               => true,
			'CI'                           => true,
			'Cased'                        => true,
			'Changes_When_Casefolded'      => true,
			'CWCF'                         => true,
			'Changes_When_Casemapped'      => true,
			'CWCM'                         => true,
			'Changes_When_Lowercased'      => true,
			'CWL'                          => true,
			'Changes_When_Titlecased'      => true,
			'CWT'                          => true,
			'Changes_When_Uppercased'      => true,
			'CWU'                          => true,
			'Dash'                         => true,
			'Default_Ignorable_Code_Point' => true,
			'DI'                           => true,
			'Deprecated'                   => true,
			'Dep'                          => true,
			'Diacritic'                    => true,
			'Dia'                          => true,
			'Emoji'                        => true,
			'Emoji_Component'              => true,
			'EComp'                        => true,
			'Emoji_Modifier'               => true,
			'EMod'                         => true,
			'Emoji_Modifier_Base'          => true,
			'EBase'                        => true,
			'Emoji_Presentation'           => true,
			'EPres'                        => true,
			'Extended_Pictographic'        => true,
			'ExtPict'                      => true,
			'Extender'                     => true,
			'Ext'                          => true,
			'Grapheme_Base'                => true,
			'Gr_Base'                      => true,
			'Grapheme_Extend'              => true,
			'Gr_Ext'                       => true,
			'Hex_Digit'                    => true,
			'Hex'                          => true,
			'IDS_Binary_Operator'          => true,
			'IDSB'                         => true,
			'IDS_Trinary_Operator'         => true,
			'IDST'                         => true,
			'ID_Continue'                  => true,
			'IDC'                          => true,
			'ID_Start'                     => true,
			'IDS'                          => true,
			'Ideographic'                  => true,
			'Ideo'                         => true,
			'Join_Control'                 => true,
			'Join_C'                       => true,
			'Logical_Order_Exception'      => true,
			'LOE'                          => true,
			'Lowercase'                    => true,
			'Lower'                        => true,
			'Math'                         => true,
			'Noncharacter_Code_Point'      => true,
			'NChar'                        => true,
			'Pattern_Syntax'               => true,
			'Pat_Syn'                      => true,
			'Pattern_White_Space'          => true,
			'Pat_WS'                       => true,
			'Quotation_Mark'               => true,
			'QMark'                        => true,
			'Radical'                      => true,
			'Regional_Indicator'           => true,
			'RI'                           => true,
			'Sentence_Terminal'            => true,
			'STerm'                        => true,
			'Soft_Dotted'                  => true,
			'SD'                           => true,
			'Terminal_Punctuation'         => true,
			'Term'                         => true,
			'Unified_Ideograph'            => true,
			'UIdeo'                        => true,
			'Uppercase'                    => true,
			'Upper'                        => true,
			'Variation_Selector'           => true,
			'VS'                           => true,
			'White_Space'                  => true,
			'space'                        => true,
			'XID_Continue'                 => true,
			'XIDC'                         => true,
			'XID_Start'                    => true,
			'XIDS'                         => true,
		);

		if ( str_contains( $spec, '=' ) ) {
			[$prop, $val] = explode( '=', $spec, 2 );
			if ( 'General_Category' === $prop || 'gc' === $prop ) {
				if ( ! isset( $gc_map[ $val ] ) ) {
					throw new JsError( "Invalid Unicode property name '$spec'", 'SyntaxError' );
				}
				$spec = $gc_map[ $val ];
			} elseif ( 'Script' === $prop || 'sc' === $prop ) {
				if ( '' === $val || ! preg_match( '/^(?:SignWriting|[A-Z][a-z]+(?:_[A-Z][a-z]*)*)$/D', $val ) ) {
					throw new JsError( "Invalid Unicode property name '$spec'", 'SyntaxError' );
				}
				$spec = 'sc=' . $val;
			} elseif ( 'Script_Extensions' === $prop || 'scx' === $prop ) {
				if ( '' === $val || ! preg_match( '/^(?:SignWriting|[A-Z][a-z]+(?:_[A-Z][a-z]*)*)$/D', $val ) ) {
					throw new JsError( "Invalid Unicode property name '$spec'", 'SyntaxError' );
				}
				$spec = 'scx=' . $val;
			} else {
				throw new JsError( "Invalid Unicode property name '$spec'", 'SyntaxError' );
			}
		} elseif ( 'Assigned' === $spec ) {
			$kind = 'p' === $kind ? 'P' : 'p';
			$spec = 'Cn';
		} elseif ( isset( $gc_map[ $spec ] ) ) {
			$spec = $gc_map[ $spec ];
		} elseif ( 'Changes_When_NFKC_Casefolded' === $spec || 'CWKCF' === $spec ) {
			throw new JsError( "Unicode property '$spec' is not supported by PCRE2", 'RangeError' );
		} elseif ( ! isset( $binary_props[ $spec ] ) ) {
			throw new JsError( "Invalid Unicode property name '$spec'", 'SyntaxError' );
		}

		if ( $this->ignore_case ) {
			throw new JsError( "Unicode property escape '\\{$kind}{{$spec}}' with the i flag is not supported by PCRE2", 'RangeError' );
		}

		return '\\' . $kind . '{' . $spec . '}';
	}

	private function unicode_escape( bool $in_class ): string {
		if ( $this->unicode && preg_match( '/\G\{([0-9A-Fa-f]+)\}/A', $this->src, $m, 0, $this->pos ) ) {
			$this->pos += strlen( $m[0] );
			$cp         = hexdec( $m[1] );
			if ( $cp >= 0xD800 && $cp <= 0xDFFF ) {
				if ( $in_class ) {
					throw new JsError( 'Lone surrogate escapes in regex character classes are not supported', 'SyntaxError' ); }
				return '(?!)';
			}

			return '\x{' . $m[1] . '}';
		}
		if ( ! preg_match( '/\G[0-9A-Fa-f]{4}/A', $this->src, $m, 0, $this->pos ) ) {
			if ( $this->unicode ) {
				throw new JsError( 'Invalid Unicode escape', 'SyntaxError' ); }
			return 'u';
		}
		$this->pos += 4;
		$cp         = hexdec( $m[0] );
		if ( ! $this->unicode && $cp >= 0xD800 && $cp <= 0xDFFF ) {
			throw new JsError( 'Surrogate regex escapes require Unicode mode; add the u flag', 'SyntaxError' );
		}
		if ( $cp >= 0xD800 && $cp <= 0xDBFF && preg_match( '/\G\\\\u([dD][c-fC-F][0-9A-Fa-f]{2})/A', $this->src, $lo, 0, $this->pos ) ) {
			$this->pos                    += 6;
			$cp                            = 0x10000 + ( ( $cp - 0xD800 ) << 10 ) + ( hexdec( $lo[1] ) - 0xDC00 );
			$this->requiresUnicodeOnAstral = true; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		} elseif ( $cp >= 0xD800 && $cp <= 0xDFFF ) {
			if ( $in_class ) {
				throw new JsError( 'Lone surrogate escapes in regex character classes are not supported', 'SyntaxError' ); }
			$this->requiresUnicodeOnAstral = true; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
			return '(?!)'; // a lone surrogate can never occur in UTF-8 input
		}

		return sprintf( '\x{%x}', $cp );
	}

	/**
	 * A character class. Negated shorthands (\D \W \S) cannot nest in a PCRE
	 * class, so a class containing them becomes an alternation/lookahead.
	 */
	private function char_class(): string {
		$this->requiresUnicodeOnAstral = true; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Preserve the existing PHP property name.
		$negated                       = ( $this->src[ $this->pos ] ?? '' ) === '^';
		if ( $negated ) {
			++$this->pos;
		}
		$body         = '';
		$has_prev     = false;
		$prev_is_set  = false;
		$pending_dash = false;
		$complements  = array();
		$len          = strlen( $this->src );
		while ( $this->pos < $len && ']' !== $this->src[ $this->pos ] ) {
			$c = $this->src[ $this->pos++ ];
			if ( '\\' === $c ) {
				$next   = $this->src[ $this->pos ] ?? '';
				$is_set = in_array( $next, array( 'd', 'D', 'w', 'W', 's', 'S' ), true )
					|| ( $this->unicode && ( 'p' === $next || 'P' === $next ) );
				$frag   = $this->escape( true );
				if ( $pending_dash && $is_set ) {
					throw new JsError( 'Character-class escapes adjacent to hyphens are not supported; escape literal hyphens', 'SyntaxError' );
				}
				if ( $pending_dash ) {
					$pending_dash = false;
					$has_prev     = false;
					$prev_is_set  = false;
				} else {
					$has_prev    = true;
					$prev_is_set = $is_set;
				}
				if ( str_starts_with( $frag, "\0" ) ) {
					$complements[] = array(
						'D' => '0-9',
						'W' => self::WORD,
						'S' => Js::WS,
					)[ $frag[1] ];
					continue;
				}
				$body .= $frag;
			} elseif ( '-' === $c ) {
				$is_trailing = $this->pos >= $len || ']' === $this->src[ $this->pos ];
				if ( ! $has_prev || $is_trailing || $pending_dash ) {
					$body .= '\\-';
					if ( $pending_dash ) {
						$pending_dash = false;
						$has_prev     = false;
						$prev_is_set  = false;
					} else {
						$has_prev    = true;
						$prev_is_set = false;
					}
				} else {
					if ( $prev_is_set ) {
						throw new JsError( 'Character-class escapes adjacent to hyphens are not supported; escape literal hyphens', 'SyntaxError' );
					}
					$pending_dash = true;
					$body        .= '-';
				}
			} elseif ( '[' === $c || '/' === $c ) {
				if ( $pending_dash ) {
					$pending_dash = false;
					$has_prev     = false;
					$prev_is_set  = false;
				} else {
					$has_prev    = true;
					$prev_is_set = false;
				}
				$body .= '\\' . $c;
			} else {
				if ( ord( $c ) >= 0x80 ) {
					--$this->pos;
					$char_len   = Js::charLenAt( $this->src, $this->pos );
					$c          = substr( $this->src, $this->pos, $char_len );
					$this->pos += $char_len;
				}
				if ( $pending_dash ) {
					$pending_dash = false;
					$has_prev     = false;
					$prev_is_set  = false;
				} else {
					$has_prev    = true;
					$prev_is_set = false;
				}
				$body .= $c;
			}
		}
		if ( $this->pos >= $len ) {
			throw new JsError( "Invalid regular expression: /{$this->src}/: Unterminated character class", 'SyntaxError' );
		}
		++$this->pos; // ']'

		if ( array() === $complements ) {
			if ( '' === $body ) {
				return $negated ? '(?s:.)' : '(?!)';
			}

			return '[' . ( $negated ? '^' : '' ) . $body . ']';
		}
		if ( ! $negated ) {
			$alts = '' === $body ? array() : array( '[' . $body . ']' );
			foreach ( $complements as $set ) {
				$alts[] = '[^' . $set . ']';
			}

			return '(?:' . implode( '|', $alts ) . ')';
		}
		$out = '' === $body ? '' : '(?![' . $body . '])';
		foreach ( $complements as $set ) {
			$out .= '(?=[' . $set . '])';
		}

		return '(?:' . $out . '(?s:.))';
	}
}
