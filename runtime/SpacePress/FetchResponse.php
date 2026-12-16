<?php

declare(strict_types=1);

namespace SpacePress;

/**
 * What `await fetch(...)` returns: the WHATWG Response fields and streaming body (`ReadableStream`).
 * `text()`, `json()`, `arrayBuffer()`, `bytes()` and `blob()` return promises that consume the body once.
 */
final class FetchResponse implements \JsonSerializable, \Stringable {

	public readonly bool $ok;
	private readonly bool $decoded_transport;
	private bool $used = false;
	private ?string $raw_body;
	private ?JsReadableStream $stream;

	public function __construct(
		public readonly int $status,
		public readonly string $statusText, // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- Preserve the existing PHP variable name.
		public readonly string $url,
		public readonly bool $redirected,
		public readonly FetchHeaders $headers,
		string|JsReadableStream|null $body = null,
		?bool $decoded_transport = null,
	) {
		$this->ok                = $status >= 200 && $status <= 299;
		$this->raw_body          = is_string( $body ) ? $body : null;
		$this->stream            = $body instanceof JsReadableStream ? $body : null;
		$this->decoded_transport = $decoded_transport ?? ( '' !== $url );
	}

	public function body(): ?JsReadableStream {
		if ( null !== $this->stream ) {
			return $this->stream;
		}
		if ( null === $this->raw_body ) {
			return null;
		}
		if ( $this->used ) {
			$this->stream            = new JsReadableStream(
				new JsObject(
					array(
						'start' => static function ( mixed $controller ): JsUndefined {
							Js::dynamicCallMethod( $controller, 'close', new JsArray() );
							return JsUndefined::Value;
						},
					)
				),
				new JsObject( array( 'highWaterMark' => 0 ) )
			);
			$this->stream->disturbed = true;
			return $this->stream;
		}
		$bytes        = $this->raw_body;
		$sent         = false;
		$this->stream = new JsReadableStream(
			new JsObject(
				array(
					'pull' => static function ( mixed $controller ) use ( $bytes, &$sent ): JsUndefined {
						if ( ! $sent ) {
							$sent = true;
							if ( '' !== $bytes ) {
								Js::dynamicCallMethod( $controller, 'enqueue', new JsArray( array( JsTypedArray::fromBytes( $bytes ) ) ) );
							}
						}
						Js::dynamicCallMethod( $controller, 'close', new JsArray() );
						return JsUndefined::Value;
					},
				)
			),
			new JsObject( array( 'highWaterMark' => 0 ) )
		);
		return $this->stream;
	}

	// phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Match WHATWG Response.bodyUsed.
	public function bodyUsed(): bool {
		return $this->used || ( null !== $this->stream && $this->stream->disturbed );
	}

	private function read_bytes(): JsPromise {
		if ( null === $this->stream && null === $this->raw_body ) {
			return JsPromise::from( '' );
		}
		if ( $this->bodyUsed() || ( null !== $this->stream && $this->stream->locked() ) ) {
			return JsPromise::rejected( new JsError( 'Body is unusable: Body has already been read', 'TypeError' ) );
		}
		$this->used = true;
		if ( null === $this->stream ) {
			return JsPromise::from( $this->raw_body );
		}
		$stream = $this->stream;
		return JsJobs::async(
			static function () use ( $stream ): string {
				$reader = $stream->getReader();
				$out    = '';
				try {
					while ( true ) {
						$result = JsJobs::await( Js::dynamicCallMethod( $reader, 'read', new JsArray() ) );
						if ( Js::truthy( Js::dynamicGet( $result, 'done' ) ) ) {
							break;
						}
						$chunk = Js::dynamicGet( $result, 'value' );
						$out  .= match ( true ) {
							is_string( $chunk ) => $chunk,
							$chunk instanceof JsArrayBuffer => $chunk->bytes,
							$chunk instanceof JsTypedArray, $chunk instanceof JsDataView => $chunk->bytes(),
							default => Js::str( $chunk ),
						};
					}
				} finally {
					Js::dynamicCallMethod( $reader, 'releaseLock', new JsArray() );
				}
				return $out;
			}
		);
	}

	public function text(): JsPromise {
		return $this->read_bytes()->then( static fn ( string $bytes ): string => JsText::decode( $bytes ) );
	}

	public function json(): JsPromise {
		return $this->text()->then( static fn ( string $text ): mixed => Js::jsonParse( $text ) );
	}

	// phpcs:ignore WordPress.NamingConventions.ValidFunctionName.MethodNameInvalid -- Match WHATWG Response.arrayBuffer.
	public function arrayBuffer(): JsPromise {
		return $this->read_bytes()->then( static fn ( string $bytes ): JsArrayBuffer => new JsArrayBuffer( $bytes ) );
	}

	public function bytes(): JsPromise {
		return $this->read_bytes()->then( static fn ( string $bytes ): JsTypedArray => JsTypedArray::fromBytes( $bytes ) );
	}

	public function blob(): JsPromise {
		$type = strtolower( $this->headers->get( 'content-type' ) ?? '' );
		return $this->read_bytes()->then(
			static fn ( string $bytes ): JsBlob => new JsBlob( $bytes, $type, null, 0, '' === $bytes ? array() : array( strlen( $bytes ) ) )
		);
	}

	public function jsonSerialize(): \stdClass {
		return new \stdClass();
	}

	public function __toString(): string {
		return '[object Response]';
	}

	/** Entry point for JSON route handlers compiled before the shared body conversion. */
	public static function from_json( mixed $data, mixed $init = null ): self {
		return self::from( $data, $init, 'application/json' );
	}

	/** Older compilers passed an empty string for both null and empty bodies and no media type. */
	public static function from( mixed $body = null, mixed $init = null, ?string $type = null ): self {
		$status      = 200;
		$status_text = '';
		$raw_headers = JsUndefined::Value;
		if ( null !== $init && JsUndefined::Value !== $init ) {
			// Plain records can be read directly unless coercion could change a later option.
			if ( $init instanceof JsObject && null === $init->class && ! $init->hidden
				&& ! is_object( $init->p['status'] ?? null ) && ! is_object( $init->p['statusText'] ?? null ) ) {
				$init = $init->p;
			}
			$plain = is_array( $init );
			if ( ! $plain && ! Js::is_object_value( $init ) ) {
				throw new JsError( 'Response init must be an object', 'TypeError' );
			}
			$status = $plain ? ( array_key_exists( 'status', $init ) ? $init['status'] : 200 ) : Js::dynamicGet( $init, 'status' );
			if ( JsUndefined::Value === $status ) {
				$status = 200;
			} elseif ( ! is_int( $status ) || $status >= 65536 ) {
				$status = Js::toNumber( $status );
				$status = is_finite( $status ) ? (int) fmod( $status, 65536 ) : 0;
			}
			$status_text = $plain ? ( array_key_exists( 'statusText', $init ) ? $init['statusText'] : '' ) : Js::dynamicGet( $init, 'statusText' );
			if ( ! is_string( $status_text ) ) {
				$status_text = JsUndefined::Value === $status_text ? '' : Js::str( $status_text );
			}
			// ByteString conversion precedes the headers getter. HTTP validation follows status validation.
			if ( '' !== $status_text && 0 !== preg_match( '/[^\x00-\x{FF}]/u', $status_text ) ) {
				throw new JsError( 'Response statusText must be a ByteString', 'TypeError' );
			}
			$raw_headers = $plain ? ( array_key_exists( 'headers', $init ) ? $init['headers'] : JsUndefined::Value ) : Js::dynamicGet( $init, 'headers' );
			if ( JsUndefined::Value !== $raw_headers && ! is_array( $raw_headers ) && ! Js::is_object_value( $raw_headers ) ) {
				throw new JsError( 'Response headers must be an object or pairs', 'TypeError' );
			}
		}

		if ( 'application/json' === $type ) {
			$body = Js::jsonStringify( JsBinary::refuseWire( $body, 'Response.json' ) ) ?? throw new JsError( 'Response.json value is not JSON serializable', 'TypeError' );
		} elseif ( JsUndefined::Value === $body ) {
			$body = null;
		}
		if ( $status < 200 || $status > 599 ) {
			throw new JsError( 'Response status must be between 200 and 599', 'RangeError' );
		}
		if ( '' !== $status_text && 0 !== preg_match( '/[\x00-\x08\x0A-\x1F\x7F]/', $status_text ) ) {
			throw new JsError( 'Response statusText contains an invalid reason-phrase character', 'TypeError' );
		}
		$headers = new FetchHeaders( $raw_headers );
		if ( null !== $body && in_array( $status, array( 204, 205, 304 ), true ) ) {
			if ( null !== $type || '' !== $body ) {
				throw new JsError( "Response status $status cannot have a body", 'TypeError' );
			}
			$body = null;
		}
		if ( null !== $body && null !== $type && ( JsUndefined::Value === $raw_headers || ! $headers->has( 'content-type' ) ) ) {
			$headers->set( 'content-type', $type );
		}

		return new self( $status, $status_text, '', false, $headers, $body );
	}

	/** Route transport representation. */
	public function to_route_array(): array {
		$body = null === $this->stream
			? $this->raw_body ?? ''
			: (string) JsJobs::await( $this->read_bytes() );

		$headers = $this->headers->sorted();
		if ( $this->decoded_transport ) {
			// cURL decodes compressed responses (CURLOPT_ENCODING => ''), so wire content-encoding
			// and content-length headers no longer describe the decoded body forwarded to clients.
			unset( $headers['content-encoding'], $headers['content-length'] );
		}

		return array(
			'status'  => $this->status,
			'headers' => $headers,
			'body'    => $body,
		);
	}
}
