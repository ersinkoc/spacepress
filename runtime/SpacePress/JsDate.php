<?php

declare(strict_types=1);

namespace SpacePress;

/**
 * A JavaScript Date value backed by epoch milliseconds and PHP's DateTimeImmutable.
 *
 * Keeps `$milliseconds` as the single serialized property so receipts and snapshots
 * stay compact and deterministic.
 */
final class JsDate {

	private const MAX_TIME = 8640000000000000.0;

	public function __construct( public int|float $milliseconds ) {}

	/** Clip a timestamp to the ECMAScript ±8.64e15 ms range, truncating toward zero. */
	public static function time_clip( float $t ): int|float {
		if ( ! is_finite( $t ) || abs( $t ) > self::MAX_TIME ) {
			return NAN;
		}
		$clipped = (int) Js::trunc( $t );
		return 0 === $clipped ? 0 : $clipped;
	}

	/**
	 * `Date.UTC(year, month = 0, day = 1, hours = 0, minutes = 0, seconds = 0, ms = 0)`.
	 *
	 * @param mixed ...$args
	 */
	public static function utc( mixed ...$args ): int|float {
		return self::component_time( $args, true );
	}

	/** Multi-argument new Date(...) uses local time. */
	public static function from_components( mixed ...$args ): self {
		return new self( self::component_time( $args, false ) );
	}

	private static function component_time( array $args, bool $utc ): int|float {
		$parts = array( NAN, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0 );
		// Later conversions can still have side effects or throw after an invalid component.
		for ( $i = 0, $count = min( count( $args ), 7 ); $i < $count; $i++ ) {
			$value       = $args[ $i ];
			$parts[ $i ] = is_int( $value ) ? (float) $value : Js::trunc( Js::toNumber( $value ) );
		}
		if ( $parts[0] >= 0.0 && $parts[0] <= 99.0 ) {
			$parts[0] += 1900.0;
		}
		return self::make_ms( $utc, ...$parts );
	}

	/**
	 * `Date.parse(str)` and single-string `new Date(str)`.
	 * Handles ECMAScript ISO-8601 first (date-only is UTC; date-time without zone is local),
	 * then falls back to `DateTimeImmutable` for RFC 2822 and common date formats; invalid strings return `NAN`.
	 */
	public static function parse( string $s ): int|float {
		$re = '/^([+-]\d{6}|\d{4})(?:-(\d{2})(?:-(\d{2}))?)?'
			. '(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?)?$/iD';
		if ( preg_match( $re, $s, $m ) === 1 ) {
			$has_time = ( $m[4] ?? '' ) !== '';
			$y        = (int) $m[1];
			$mo       = ( $m[2] ?? '' ) === '' ? 1 : (int) $m[2];
			$d        = ( $m[3] ?? '' ) === '' ? 1 : (int) $m[3];
			$h        = (int) ( $m[4] ?? 0 );
			$mi       = (int) ( $m[5] ?? 0 );
			$sec      = (int) ( $m[6] ?? 0 );
			$fraction = $m[7] ?? '';
			$ms       = '' === $fraction ? 0 : (int) substr( $fraction . '00', 0, 3 );
			if ( '-000000' === $m[1] ) {
				// A forbidden negative-zero year leaves the other fields to the legacy parser.
				if ( $has_time || ! isset( $m[2] ) ) {
					return NAN;
				}
				$fields = array( $s, $mo, $d );
			} elseif ( $mo < 1 || $mo > 12 || $d < 1 || $d > 31 ) {
				// An invalid date-only input can still be month/day/year.
				if ( $has_time || $y < 1 || $y > 12 ) {
					return NAN;
				}
				$fields = $m;
			} else {
				if ( $mi > 59 || $sec > 59
					|| $h > 24 || ( 24 === $h && ( $mi + $sec > 0 || trim( $fraction, '0' ) !== '' ) ) ) {
					return NAN;
				}
				$zone = $m[8] ?? '';
				if ( $has_time && '' === $zone ) {
					return self::make_ms( false, $y, $mo - 1, $d, $h, $mi, $sec, $ms );
				}
				$offset = 0;
				if ( strlen( $zone ) > 1 ) {
					$zh = (int) substr( $zone, 1, 2 );
					$zm = (int) substr( $zone, -2 );
					if ( $zh > 23 || $zm > 59 ) {
						return NAN;
					}
					$offset = ( '-' === $zone[0] ? -1 : 1 ) * ( $zh * 60 + $zm ) * 60000;
				}
				$days = self::days_from_civil( $y, $mo, 1 ) + $d - 1;
				return self::time_clip( (float) ( $days * 86400000 + ( ( $h * 60 + $mi ) * 60 + $sec ) * 1000 + $ms - $offset ) );
			}
		}

		$trimmed = trim( $s );
		if ( '' === $trimmed ) {
			return NAN;
		}
		if ( preg_match( '/^[+-]?\d+(?:-\d+){0,2}T\d/i', $trimmed ) ) {
			return NAN;
		}
		if ( preg_match( '/^\d{4}-?W\d{2}/i', $trimmed ) ) {
			return NAN;
		}
		// Legacy date comments separate tokens and can nest.
		if ( str_contains( $trimmed, '(' ) ) {
			$depth = 0;
			$plain = '';
			for ( $i = 0, $length = strlen( $trimmed ); $i < $length; $i++ ) {
				if ( '(' === $trimmed[ $i ] ) {
					++$depth;
					$plain .= ' ';
				} elseif ( 0 === $depth ) {
					$plain .= $trimmed[ $i ];
				} elseif ( ')' === $trimmed[ $i ] ) {
					--$depth;
				}
			}
			$trimmed = trim( $plain );
			if ( '' === $trimmed ) {
				return NAN;
			}
		}
		// A final period is legacy punctuation unless it starts an empty time fraction.
		// Keep this after ISO parsing so a punctuated date-only value uses local time.
		if ( str_ends_with( $trimmed, '.' ) ) {
			if ( preg_match( '/\dT\d|(?:^|\s)\d{1,2}:\d{2}(?::\d{2})?\.+$/i', $trimmed ) ) {
				return NAN;
			}
			$trimmed = rtrim( $trimmed, ' .' );
		}
		// Without a date PHP would supply today's calendar fields.
		if ( preg_match( '/^\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[ap]m)?(?:\s*[a-z]+)?(?:\s*[+-]\d{1,2}(?::?\d{2})?)?$/i', $trimmed ) ) {
			return NAN;
		}
		// In legacy YYYY-DDD the second number is a month, not a day of year.
		if ( preg_match( '/^(\d{4})-(\d{3})$/D', $trimmed, $numeric ) ) {
			$fields = $numeric;
		}
		// In legacy numeric dates, a possible day in the first position means month/day/year.
		// Missing fields default to 1, so "12" is December 2001 and "32" is January 2032.
		if ( isset( $fields ) || preg_match( '~^@?[+-]?(\d+)(?:(?:\s+|[.,/-])(\d{1,2})(?:(?:\s+|[.,/-])(\d{1,4})(\s+.*)?)?)?$~D', $trimmed, $fields ) ) {
			$year  = (int) $fields[1];
			$month = (int) ( $fields[2] ?? 1 );
			$day   = (int) ( $fields[3] ?? 1 );
			if ( $year >= 1 && $year <= 31 ) {
				[$year, $month, $day] = array( $day, $year, $month );
			}
			if ( $month < 1 || $month > 12 || $day < 1 || $day > 31 ) {
				return NAN;
			}
			if ( $year < 100 ) {
				$year += $year < 50 ? 2000 : 1900;
			}
			if ( ! isset( $fields[4] ) ) {
				return self::make_ms( false, $year, $month - 1, $day, 0, 0, 0, 0 );
			}
			// A numeric date can be followed by a clock or a named zone, never another date.
			if ( ! preg_match( '/^\s+(?:\d{1,2}:\d{2}(?=\s|:|Z|[+-]|$)|[ECMP][SD]T(?=\s+[a-z]|$)|(?:UTC?|GMT|Z)\b)/i', $fields[4] ) ) {
				return NAN;
			}
			$trimmed = sprintf( '%04d-%02d-%02d', $year, $month, $day ) . $fields[4];
		}

		// Reject PHP-only relative keywords and `@timestamp` syntax that JS Date.parse never accepts.
		if ( ! preg_match( '/\d/', $trimmed ) || str_starts_with( $trimmed, '@' )
			|| preg_match( '/^(?:now|today|tomorrow|yesterday|first|last|next|previous|this|ago)\b/i', $trimmed ) === 1
			|| preg_match( '/^[+-]\s*\d+\s+[a-z]/i', $trimmed ) === 1 ) {
			return NAN;
		}
		// Reject ISO-like strings with invalid hour 24+ or non-zero minute/second at 24:00, or malformed `YYYYT...`.
		if ( preg_match( '/^\d{4}T|\dT\d.*\s/i', $trimmed ) === 1 ) {
			return NAN;
		}
		if ( preg_match( '/\b24:(?:0*[1-9]|[0-9]{2}:0*[1-9]|[0-9]{2}:[0-9]{2}\.0*[1-9])/', $trimmed ) === 1 ) {
			return NAN;
		}
		// PHP moves the date forward to a mismatched weekday and pivots years at 70 instead of 50.
		$candidate = preg_replace( '/^(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*,?\s+/i', '', $trimmed ) ?? $trimmed;
		$months    = '/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i';
		if ( preg_match( $months, $candidate, $month_name ) ) {
			if ( ! str_contains( $candidate, ':' ) && preg_match( '/\s[+-]\d{4}$/D', $candidate )
				&& ! preg_match( '/(?:UTC?|GMT)\s*[+-]\d{4}$/iD', $candidate ) ) {
				return NAN;
			}
			// With a named month, a number outside 1..31 is the year, even when it comes first.
			if ( preg_match( '/^(?:[a-z]+\s+(\d{1,4})|(\d{1,4})\s+[a-z]+),?(?:\s+(\d{1,4})(?![\d:]))?+(?=\s|[z,]$|$)/i', $candidate, $parts ) ) {
				$day  = (int) ( '' !== $parts[1] ? $parts[1] : $parts[2] );
				$year = (int) ( $parts[3] ?? 1 );
				if ( 0 === $day || $day > 31 ) {
					[$day, $year] = array( $year, $day );
				}
				if ( $day < 1 || $day > 31 ) {
					return NAN;
				}
				if ( $year < 100 ) {
					$year += $year < 50 ? 2000 : 1900;
				}
				if ( $parts[0] === $candidate ) {
					$month = intdiv( stripos( 'JanFebMarAprMayJunJulAugSepOctNovDec', $month_name[0] ), 3 );
					return self::make_ms( false, $year, $month, $day, 0, 0, 0, 0 );
				}
				$suffix = substr( $candidate, strlen( $parts[0] ) );
				// Only Z can directly follow a minutes or seconds field.
				if ( preg_match( '/:\d+[a-y]/i', $suffix ) ) {
					return NAN;
				}
				$candidate = $day . ' ' . $month_name[0] . ' ' . $year . $suffix;
			}
		}
		if ( str_contains( $candidate, ':60' ) && preg_match( '/(\d{1,2}:\d{2}):60(?:\.(\d+))?(?!\d)/', $candidate, $leap ) ) {
			// With a named month V8 skips the invalid seconds field and reads the next number instead.
			$seconds = (int) ( $leap[2] ?? 0 );
			if ( $seconds > 59 || ! preg_match( $months, $candidate ) ) {
				return NAN;
			}
			$candidate = str_replace( $leap[0], $leap[1] . sprintf( ':%02d', $seconds ), $candidate );
		}
		// PHP accepts additional timezone abbreviations and silently ignores some trailing words.
		if ( preg_match( '/[a-z.]+$/i', $candidate, $zone ) && ! preg_match( $months, $zone[0] )
			&& ! preg_match( '/^(?:UTC?|GMT|Z|[ECMP][SD]T|AM|PM)$/iD', $zone[0] ) ) {
			return NAN;
		}
		$candidate = preg_replace( '/\s(?:UTC?|GMT|Z)\s*(?=[+-]|$)/i', ' GMT', $candidate ) ?? $candidate;
		// For legacy dates the final timezone wins. PHP uses the first.
		$candidate = preg_replace( '/\s(?:UTC?|GMT|Z|[ECMP][SD]T|(?:GMT)?[+-]\d{2}:?\d{2})\s+(?=(?:GMT|[ECMP][SD]T|[+-]\d{2}:?\d{2})$)/i', ' ', $candidate ) ?? $candidate;
		try {
			$dt = new \DateTimeImmutable( $candidate, self::local_tz() );
		} catch ( \Throwable ) {
			return NAN;
		}
		$sec = $dt->getTimestamp();
		$ms  = (int) floor( (int) $dt->format( 'u' ) / 1000 );
		return self::time_clip( (float) ( $sec * 1000 + $ms ) );
	}

	// ---------------------------------------------------------------- getters

	public function getTime(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->milliseconds;
	}

	public function valueOf(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->milliseconds;
	}

	public function getUTCFullYear(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( true );
		return null === $dt ? NAN : (int) $dt->format( 'Y' );
	}

	public function getUTCMonth(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( true );
		return null === $dt ? NAN : (int) $dt->format( 'n' ) - 1;
	}

	public function getUTCDate(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( true );
		return null === $dt ? NAN : (int) $dt->format( 'j' );
	}

	public function getUTCDay(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( true );
		return null === $dt ? NAN : (int) $dt->format( 'w' );
	}

	public function getUTCHours(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( true );
		return null === $dt ? NAN : (int) $dt->format( 'G' );
	}

	public function getUTCMinutes(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( true );
		return null === $dt ? NAN : (int) $dt->format( 'i' );
	}

	public function getUTCSeconds(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( true );
		return null === $dt ? NAN : (int) $dt->format( 's' );
	}

	public function getUTCMilliseconds(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$t = self::time_clip( (float) $this->milliseconds );
		if ( is_float( $t ) ) {
			return NAN;
		}
		$ms = $t % 1000;
		return $ms < 0 ? $ms + 1000 : $ms;
	}

	public function getFullYear(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		return null === $dt ? NAN : (int) $dt->format( 'Y' );
	}

	public function getYear(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		return null === $dt ? NAN : (int) $dt->format( 'Y' ) - 1900;
	}

	public function getMonth(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		return null === $dt ? NAN : (int) $dt->format( 'n' ) - 1;
	}

	public function getDate(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		return null === $dt ? NAN : (int) $dt->format( 'j' );
	}

	public function getDay(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		return null === $dt ? NAN : (int) $dt->format( 'w' );
	}

	public function getHours(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		return null === $dt ? NAN : (int) $dt->format( 'G' );
	}

	public function getMinutes(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		return null === $dt ? NAN : (int) $dt->format( 'i' );
	}

	public function getSeconds(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		return null === $dt ? NAN : (int) $dt->format( 's' );
	}

	public function getMilliseconds(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->getUTCMilliseconds();
	}

	public function getTimezoneOffset(): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		if ( null === $dt ) {
			return NAN;
		}
		$offset = (int) intdiv( $dt->getOffset(), 60 );
		return 0 === $offset ? 0 : -$offset;
	}

	// ---------------------------------------------------------------- setters

	public function setTime( mixed $time = JsUndefined::Value ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$this->milliseconds = self::time_clip( (float) Js::toNumber( $time ) );
		return $this->milliseconds;
	}

	public function setUTCMilliseconds( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( true, false, 6, $args );
	}

	public function setUTCSeconds( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( true, false, 5, $args );
	}

	public function setUTCMinutes( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( true, false, 4, $args );
	}

	public function setUTCHours( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( true, false, 3, $args );
	}

	public function setUTCDate( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( true, false, 2, $args );
	}

	public function setUTCMonth( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( true, false, 1, $args );
	}

	public function setUTCFullYear( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( true, true, 0, $args );
	}

	public function setMilliseconds( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( false, false, 6, $args );
	}

	public function setSeconds( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( false, false, 5, $args );
	}

	public function setMinutes( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( false, false, 4, $args );
	}

	public function setHours( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( false, false, 3, $args );
	}

	public function setDate( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( false, false, 2, $args );
	}

	public function setMonth( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( false, false, 1, $args );
	}

	public function setFullYear( mixed ...$args ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->set_components( false, true, 0, $args );
	}

	public function setYear( mixed $year = JsUndefined::Value ): int|float { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$y = (float) Js::toNumber( $year );
		if ( ! is_finite( $y ) ) {
			$this->milliseconds = NAN;
			return NAN;
		}
		$yi = Js::trunc( $y );
		if ( $yi >= 0.0 && $yi <= 99.0 ) {
			$yi += 1900.0;
		}
		return $this->setFullYear( $yi );
	}

	// ---------------------------------------------------------------- formatting

	public function toISOString(): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return Js::iso( $this->milliseconds );
	}

	public function toJSON(): ?string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return Js::dateJSON( $this->milliseconds );
	}

	public function toUTCString(): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( true );
		if ( null === $dt ) {
			return 'Invalid Date';
		}
		return sprintf(
			'%s, %s %s %s %s GMT',
			$dt->format( 'D' ),
			$dt->format( 'd' ),
			$dt->format( 'M' ),
			self::format_year( (int) $dt->format( 'Y' ) ),
			$dt->format( 'H:i:s' ),
		);
	}

	public function toGMTString(): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		return $this->toUTCString();
	}

	public function toDateString(): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		if ( null === $dt ) {
			return 'Invalid Date';
		}
		return sprintf(
			'%s %s %s %s',
			$dt->format( 'D' ),
			$dt->format( 'M' ),
			$dt->format( 'd' ),
			self::format_year( (int) $dt->format( 'Y' ) ),
		);
	}

	public function toTimeString(): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		if ( null === $dt ) {
			return 'Invalid Date';
		}
		$tz_name = $dt->getTimezone()->getName();
		if ( 'UTC' === $tz_name ) {
			$tz_name = 'Coordinated Universal Time';
		}
		return $dt->format( 'H:i:s \G\M\TO' ) . ' (' . $tz_name . ')';
	}

	public function toString(): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		$dt = $this->to_datetime( false );
		if ( null === $dt ) {
			return 'Invalid Date';
		}
		return $this->toDateString() . ' ' . $this->toTimeString();
	}

	public function toLocaleString( mixed $locales = JsUndefined::Value, mixed $options = JsUndefined::Value ): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		if ( ! is_finite( (float) $this->milliseconds ) ) {
			return 'Invalid Date';
		}
		return JsIntl::format_date_locale( $this->milliseconds, $locales, $options, 'all' );
	}

	public function toLocaleDateString( mixed $locales = JsUndefined::Value, mixed $options = JsUndefined::Value ): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		if ( ! is_finite( (float) $this->milliseconds ) ) {
			return 'Invalid Date';
		}
		return JsIntl::format_date_locale( $this->milliseconds, $locales, $options, 'date' );
	}

	public function toLocaleTimeString( mixed $locales = JsUndefined::Value, mixed $options = JsUndefined::Value ): string { // phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- JS Date API name.
		if ( ! is_finite( (float) $this->milliseconds ) ) {
			return 'Invalid Date';
		}
		return JsIntl::format_date_locale( $this->milliseconds, $locales, $options, 'time' );
	}

	// ---------------------------------------------------------------- internals

	private static function format_year( int $year ): string {
		if ( $year < 0 ) {
			return '-' . sprintf( '%04d', abs( $year ) );
		}
		return sprintf( '%04d', $year );
	}

	private static function local_tz(): \DateTimeZone {
		return new \DateTimeZone( date_default_timezone_get() );
	}

	private function to_datetime( bool $utc, int|float|null $timestamp = null ): ?\DateTimeImmutable {
		$t = self::time_clip( (float) ( $timestamp ?? $this->milliseconds ) );
		if ( is_float( $t ) ) {
			return null;
		}
		$sec = intdiv( $t, 1000 );
		$rem = $t % 1000;
		if ( $rem < 0 ) {
			--$sec;
		}
		$tz = $utc ? new \DateTimeZone( 'UTC' ) : self::local_tz();
		return ( new \DateTimeImmutable( '@' . $sec ) )->setTimezone( $tz );
	}

	/**
	 * Shared component setter for both UTC and local setters.
	 * Slot order: [0: year, 1: month (0..11), 2: day, 3: hour, 4: min, 5: sec, 6: ms].
	 *
	 * @param list<mixed> $args
	 */
	private function set_components( bool $utc, bool $allow_from_nan, int $start_slot, array $args ): int|float {
		$max_slots = match ( $start_slot ) {
			0 => 3, // year, month?, day?
			1 => 2, // month, day?
			2 => 1, // day
			3 => 4, // hour, min?, sec?, ms?
			4 => 3, // min, sec?, ms?
			5 => 2, // sec, ms?
			default => 1, // ms
		};
		$arg_count = min( count( $args ), $max_slots );
		if ( 0 === $arg_count ) {
			$this->milliseconds = NAN;
			return NAN;
		}
		// The first coercion can change this Date. Later coercions must use that saved time.
		$given     = array( Js::trunc( Js::toNumber( $args[0] ) ) );
		$timestamp = $this->milliseconds;
		for ( $i = 1; $i < $arg_count; $i++ ) {
			$given[] = Js::trunc( Js::toNumber( $args[ $i ] ) );
		}
		$dt = $this->to_datetime( $utc, $timestamp );
		if ( null === $dt ) {
			if ( ! $allow_from_nan ) {
				$this->milliseconds = NAN;
				return NAN;
			}
			$parts = array( 1970.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0 );
		} else {
			$t     = (int) self::time_clip( (float) $timestamp );
			$ms    = $t % 1000;
			$ms    = $ms < 0 ? $ms + 1000 : $ms;
			$parts = array(
				(float) (int) $dt->format( 'Y' ),
				(float) ( (int) $dt->format( 'n' ) - 1 ),
				(float) (int) $dt->format( 'j' ),
				(float) (int) $dt->format( 'G' ),
				(float) (int) $dt->format( 'i' ),
				(float) (int) $dt->format( 's' ),
				(float) $ms,
			);
		}
		foreach ( $given as $i => $value ) {
			$parts[ $start_slot + $i ] = $value;
		}
		$this->milliseconds = self::make_ms( $utc, ...$parts );
		return $this->milliseconds;
	}

	private static function make_ms( bool $utc, float $y, float $mo, float $d, float $h, float $mi, float $s, float $ms ): int|float {
		$ym = $y + floor( $mo / 12.0 );
		if ( ! is_finite( $ym ) || abs( $ym ) > 300000.0 ) {
			return NAN;
		}
		$mn = (int) fmod( $mo, 12.0 );
		if ( $mn < 0 ) {
			$mn += 12;
		}
		$day     = (float) self::days_from_civil( (int) $ym, $mn + 1, 1 ) + $d - 1.0;
		$time    = ( ( $h * 60.0 + $mi ) * 60.0 + $s ) * 1000.0 + $ms;
		$wall_ms = $day * 86400000.0 + $time;
		if ( $utc || 'UTC' === date_default_timezone_get() ) {
			return self::time_clip( $wall_ms );
		}
		// A timezone offset can bring a wall time just outside the timestamp range within it.
		if ( ! is_finite( $wall_ms ) || abs( $wall_ms ) > self::MAX_TIME + 86400000 ) {
			return NAN;
		}
		$tz       = self::local_tz();
		$wall_sec = (int) floor( $wall_ms / 1000.0 );
		// Probe either side without expanding recurring transitions up to the target year.
		$date   = new \DateTime( '@0' );
		$offset = $tz->getOffset( $date->setTimestamp( $wall_sec - 86400 ) );
		$after  = $tz->getOffset( $date->setTimestamp( $wall_sec + 86400 ) );
		if ( $offset !== $after ) {
			// The earlier candidate yields the pre-transition offset in both gaps and overlaps.
			$offset = $tz->getOffset( $date->setTimestamp( $wall_sec - max( $offset, $after ) ) );
		}
		return self::time_clip( $wall_ms - $offset * 1000.0 );
	}

	private static function days_from_civil( int $y, int $m, int $d ): int {
		$y  -= $m <= 2 ? 1 : 0;
		$era = intdiv( $y >= 0 ? $y : $y - 399, 400 );
		$yoe = $y - $era * 400;
		$doy = intdiv( 153 * ( $m + ( $m > 2 ? -3 : 9 ) ) + 2, 5 ) + $d - 1;
		$doe = $yoe * 365 + intdiv( $yoe, 4 ) - intdiv( $yoe, 100 ) + $doy;

		return $era * 146097 + $doe - 719468;
	}
}
