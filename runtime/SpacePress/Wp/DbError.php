<?php

declare(strict_types=1);

namespace SpacePress\Wp;

/** A MySQL error from a statement SpacePress ran on the WordPress connection (errno = server error code). */
final class DbError extends \RuntimeException {

	/** Lock timeout, deadlock or lost connection. Recheck durable state before retrying. */
	public function is_transient(): bool {
		return in_array( $this->getCode(), array( 1205, 1213, 2006, 2013 ), true );
	}
}
