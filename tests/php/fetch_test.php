<?php

declare(strict_types=1);

require __DIR__ . '/../../runtime/SpacePress/bootstrap.php';
require __DIR__ . '/harness.php';

use SpacePress\App;
use SpacePress\Auth;
use SpacePress\Dialect;
use SpacePress\Fetch;
use SpacePress\FetchHeaders;
use SpacePress\FetchResponse;
use SpacePress\Html;
use SpacePress\JsAbortController;
use SpacePress\JsAbortSignal;
use SpacePress\JsArray;
use SpacePress\JsBlob;
use SpacePress\JsError;
use SpacePress\JsFormData;
use SpacePress\JsJobs;
use SpacePress\JsObject;
use SpacePress\JsPromise;
use SpacePress\JsText;
use SpacePress\JsTypedArray;
use SpacePress\JsUrlSearchParams;
use SpacePress\JsWritableStream;
use SpacePress\Media;
use SpacePress\Media\RemoteDownload;
use SpacePress\Media\VerifiedDownload;
use SpacePress\Node\Module;
use SpacePress\Schema;
use SpacePress\Source;
use SpacePress\Store;
use SpacePress\Timers;
use SpacePress\Viewer;

// The address policy, without a network: every range fetch denies.
$denied  = array(
	'0.0.0.0',
	'10.1.2.3',
	'100.64.0.1',
	'127.0.0.1',
	'169.254.169.254',
	'172.16.0.1',
	'172.31.255.255',
	'192.0.0.8',
	'192.0.2.1',
	'192.88.99.1',
	'192.168.1.1',
	'198.18.0.1',
	'198.51.100.1',
	'203.0.113.9',
	'224.0.0.1',
	'255.255.255.255',
	'::',
	'::1',
	'::ffff:127.0.0.1',
	'::ffff:10.0.0.1',
	'64:ff9b::7f00:1',
	'2001::1',
	'2001:db8::1',
	'2002:7f00:1::',
	'fc00::1',
	'fd00:ec2::254',
	'fe80::1',
	'fec0::1',
	'ff02::1',
);
$allowed = array( '1.1.1.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:1.1.1.1' );
eq(
	'private, loopback, link-local and special-purpose addresses are denied',
	array_values( array_filter( $denied, array( Fetch::class, 'allowed' ) ) ),
	array()
);
eq(
	'public addresses are allowed, including IPv4-mapped public ones',
	array_values( array_filter( $allowed, array( Fetch::class, 'allowed' ) ) ),
	$allowed
);

$code            = static function ( string $url ): string {
	try {
		Fetch::target( $url );
		return 'allowed';
	} catch ( JsError $e ) {
		assert( 'TypeError' === $e->jsName, 'Fetch::target refusals must be TypeError' );
		return $e->errorCode ?? $e->jsName;
	}
};
Fetch::$resolver = static fn ( string $host ): array => match ( $host ) {
	'public.example' => array( '93.184.216.34' ),
	'internal.example' => array( '10.0.0.5' ),
	'mixed.example' => array( '93.184.216.34', '127.0.0.1' ),
	'v6.example' => array( 'fe80::1' ),
	default => array(),
};
eq(
	'URL policy: HTTPS only, no credentials, no local or platform hosts, every resolved address checked',
	array_map(
		$code,
		array(
			'https://public.example/x',
			'http://public.example/x',
			'ftp://public.example/',
			'https://user:pw@public.example/',
			'https://localhost/',
			'https://app.localhost/',
			'https://site.space.fast/',
			'https://internal.example/',
			'https://mixed.example/',
			'https://v6.example/',
			'https://127.0.0.1/',
			'https://[::1]/',
			'https://nowhere.example/',
			'https://169.254.169.254/latest/meta-data/',
		)
	),
	array(
		'allowed',
		'sp_fetch_scheme_denied',
		'sp_fetch_scheme_denied',
		'sp_fetch_credentials_denied',
		'sp_fetch_host_denied',
		'sp_fetch_host_denied',
		'sp_fetch_host_denied',
		'sp_fetch_address_denied',
		'sp_fetch_address_denied',
		'sp_fetch_address_denied',
		'sp_fetch_address_denied',
		'sp_fetch_address_denied',
		'sp_fetch_upstream_unavailable',
		'sp_fetch_address_denied',
	)
);
eq(
	'a plugin\'s locked hosts are checked before resolution, on every hop',
	array_map(
		static function ( string $url ): string {
			try {
				Fetch::target( $url, array( 'public.example' ) );
				return 'allowed';
			} catch ( JsError $e ) {
				assert( 'TypeError' === $e->jsName );
				return $e->errorCode ?? $e->jsName;
			}
		},
		array( 'https://public.example/x', 'https://PUBLIC.example./y', 'https://other.example/', 'https://internal.example/' )
	),
	array( 'allowed', 'allowed', 'sp_fetch_host_denied', 'sp_fetch_host_denied' )
);
eq(
	'a trailing root dot and case name the same host the policy checks and the pin covers',
	array(
		Fetch::target( 'https://PUBLIC.example./a' ),
		$code( 'https://internal.example./' ),
		$code( 'https://site.space.fast./' ),
		$code( 'https://a..example/' ),
		Fetch::target( 'https://public.example./', array( 'public.example' ) ),
	),
	array(
		array( 'public.example', 443, '93.184.216.34' ),
		'sp_fetch_address_denied',
		'sp_fetch_host_denied',
		'sp_fetch_host_denied',
		array( 'public.example', 443, '93.184.216.34' ),
	)
);
eq(
	'the checked address is the one the connection is pinned to',
	Fetch::target( 'https://public.example:8443/a' ),
	array( 'public.example', 8443, '93.184.216.34' )
);
Fetch::$resolver = null;

$type = static function ( callable $f ): string {
	return JsJobs::run(
		static function () use ( $f ): string {
			try {
				$v = $f();
				if ( $v instanceof JsPromise ) {
					JsJobs::await( $v );
				}
				return 'ok';
			} catch ( JsError $e ) {
				return $e->errorCode ?? $e->getMessage();
			}
		},
		array()
	);
};
eq(
	'request shape is checked before any network work and rejects with TypeError',
	array(
		$type( fn () => Fetch::call( 42 ) ),
		$type( fn () => Fetch::call( 'https://a.example/', array( 'method' => 'CONNECT' ) ) ),
		$type(
			fn () => Fetch::call(
				'https://a.example/',
				array(
					'method' => 'GET',
					'body'   => 'x',
				)
			)
		),
		$type( fn () => Fetch::call( 'https://a.example/', array( 'headers' => array( 'x-a' => "b\r\nInjected: 1" ) ) ) ),
		$type(
			fn () => Fetch::call(
				'https://a.example/',
				array(
					'method' => 'POST',
					'body'   => str_repeat( 'x', Fetch::MAX_BODY + 1 ),
				)
			)
		),
		$type( fn () => Fetch::call( 'https://a.example/', array( 'redirect' => 'never' ) ) ),
		$type(
			fn () => Fetch::call(
				'https://a.example/',
				array(
					'method' => 'POST',
					'body'   => new JsArray( array() ),
				)
			)
		),
		$type( fn () => Fetch::call( 'https://a.example/', array( 'signal' => true ) ) ),
		$type( fn () => Fetch::call( 'https://a.example/', array( 'mode' => 'cors' ) ) ),
		$type( fn () => Fetch::call( 'https://a.example/', array( 'method' => 1 ) ) ),
	),
	array(
		'fetch() needs a URL string or URL',
		'sp_fetch_method_denied',
		'Request with GET method cannot have body.',
		'Headers: invalid header value',
		'sp_fetch_payload_too_large',
		"fetch() redirect must be 'follow', 'manual' or 'error'",
		'fetch() body must be a string, URLSearchParams, FormData, Blob, ArrayBuffer, or TypedArray',
		'fetch() signal must be an AbortSignal',
		"fetch() init option mode isn't available in SpacePress code",
		'fetch() method must be a string',
	)
);

// Headers, URLSearchParams and Response, as the WHATWG classes behave (Node prints the same).
$h = new FetchHeaders( new JsArray( array( new JsArray( array( 'X-A', ' 1 ' ) ), new JsArray( array( 'x-a', '2' ) ) ) ) );
$p = JsUrlSearchParams::construct( 'a=1&b=two+words&a=%C3%A9&c&%zz=%' );
$r = new FetchResponse( 200, 'OK', 'https://a.example/', false, FetchHeaders::received( array( 'x' => 'y' ) ), '{"a":1}' );
eq(
	'Headers join repeated names; URLSearchParams parse and serialize like the URL Standard; a body reads once',
	array(
		$h->get( 'x-A' ),
		$h->sorted(),
		(string) $p,
		$p->getAll( 'a' )->a,
		$p->get( '%zz' ),
		$r->ok,
		JsJobs::run( static fn () => JsJobs::await( $r->json() )->p, array() ),
		$r->bodyUsed(),
		$type( fn () => $r->text() ),
		$type( fn () => $r->headers->set( 'x', 'z' ) ),
	),
	array(
		'1, 2',
		array( 'x-a' => '1, 2' ),
		'a=1&b=two+words&a=%C3%A9&c=&%25zz=%25',
		array( '1', 'é' ),
		'%',
		true,
		array( 'a' => 1 ),
		true,
		'Body is unusable: Body has already been read',
		'immutable',
	)
);

// Location resolution, RFC 3986 §5.2: query-only and fragment-only references keep the base path.
foreach ( array(
	array( 'https://api.example/items/42', '?page=2', 'https://api.example/items/42?page=2' ),
	array( 'https://api.example/items/42?x=1', '#frag', 'https://api.example/items/42?x=1' ),
	array( 'https://api.example/a/b/c', '../d', 'https://api.example/a/d' ),
	array( 'https://api.example/a/b/c', './d?q', 'https://api.example/a/b/d?q' ),
	array( 'https://api.example/a/b', '../../../x', 'https://api.example/x' ),
	array( 'https://api.example:8443/a/b', '/c', 'https://api.example:8443/c' ),
	array( 'https://api.example/a', '//other.example/x', 'https://other.example/x' ),
) as [$base, $location, $expected] ) {
	eq( "Location $location against $base", Fetch::resolveUrl( $base, $location ), $expected );
}

// The pin fails closed before anything is sent.
$server = stream_socket_server( 'tcp://127.0.0.1:0', $errno, $errstr );
$port   = (int) substr( strrchr( stream_socket_get_name( $server, false ), ':' ), 1 );
stream_set_blocking( $server, false );
$attempt              = static function ( ?callable $setopt, string $host = 'localhost', ?bool $has_prereq = null, string $address = '127.0.0.1', ?int $to = null ) use ( $port ): array {
	$to ??= $port;
	$curl = curl_init( 'https://' . ( str_contains( $host, ':' ) ? "[$host]" : $host ) . ":$to/secret?token=1" );
	curl_setopt_array(
		$curl,
		array(
			CURLOPT_RETURNTRANSFER => true,
			CURLOPT_TIMEOUT        => 2,
			CURLOPT_CONNECTTIMEOUT => 2,
			CURLOPT_SSL_VERIFYPEER => false,
			CURLOPT_POSTFIELDS     => 'leak',
			CURLOPT_PROXY          => '',
		)
	);
	$options  = array();
	$setopt ??= curl_setopt( ... );
	$pinned   = Fetch::pin(
		$curl,
		$host,
		$to,
		$address,
		static function ( $handle, int $option, mixed $value ) use ( $setopt, &$options ): bool {
			$options[ $option ] = $value;
			return $setopt( $handle, $option, $value );
		},
		$has_prereq
	);
	curl_exec( $curl );
	return array( $pinned, (int) curl_getinfo( $curl, CURLINFO_REQUEST_SIZE ), $options );
};
$accepted             = static function ( $listener = null ) use ( $server ): int {
	$listener ??= $server;
	$n          = 0;
	// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- An empty nonblocking accept ends the drain loop.
	while ( ( $peer = @stream_socket_accept( $listener, 0 ) ) !== false ) {
		++$n;
		fclose( $peer );
	}
	return $n;
};
[$pinned, , $options] = $attempt( null, 'spacepress-pin.invalid' );
eq(
	'a pinned handle connects to the checked address over HTTPS without DNS',
	array( $pinned, $options[ CURLOPT_RESOLVE ], $options[ CURLOPT_PROTOCOLS ], $accepted() ),
	array( true, array( "spacepress-pin.invalid:$port:127.0.0.1" ), CURLPROTO_HTTPS, 1 )
);
if ( defined( 'CURLOPT_PREREQFUNCTION' ) ) {
	eq(
		'on PHP 8.4+, Fetch::pin uses CURLOPT_PREREQFUNCTION and preserves connection reuse',
		array(
			isset( $options[ CURLOPT_PREREQFUNCTION ] ),
			isset( $options[ CURLOPT_FRESH_CONNECT ] ),
			isset( $options[ CURLOPT_FORBID_REUSE ] ),
		),
		array( true, false, false )
	);
}
[$pinned_legacy, , $legacy_options] = $attempt( null, 'spacepress-pin-legacy.invalid', false );
eq(
	'without CURLOPT_PREREQFUNCTION (PHP < 8.4), Fetch::pin disables connection pooling while keeping HTTPS working',
	array(
		$pinned_legacy,
		$legacy_options[ CURLOPT_FRESH_CONNECT ] ?? null,
		$legacy_options[ CURLOPT_FORBID_REUSE ] ?? null,
		defined( 'CURLOPT_PREREQFUNCTION' ) ? isset( $legacy_options[ CURLOPT_PREREQFUNCTION ] ) : false,
		$accepted(),
	),
	array( true, true, true, false, 1 )
);
$failing_fresh               = static fn ( \CurlHandle $c, int $option, mixed $value ): bool => $option === CURLOPT_FRESH_CONNECT ? false : curl_setopt( $c, $option, $value );
[$pinned_fresh, $sent_fresh] = $attempt( $failing_fresh, 'localhost', false );
eq( 'when CURLOPT_FRESH_CONNECT fails on PHP < 8.4, pin fails closed with zero bytes sent', array( $pinned_fresh, $accepted(), $sent_fresh ), array( false, 0, 0 ) );
$failing_reuse               = static fn ( \CurlHandle $c, int $option, mixed $value ): bool => $option === CURLOPT_FORBID_REUSE ? false : curl_setopt( $c, $option, $value );
[$pinned_reuse, $sent_reuse] = $attempt( $failing_reuse, 'localhost', false );
eq( 'when CURLOPT_FORBID_REUSE fails on PHP < 8.4, pin fails closed with zero bytes sent', array( $pinned_reuse, $accepted(), $sent_reuse ), array( false, 0, 0 ) );
$failing         = static fn ( \CurlHandle $c, int $option, mixed $value ): bool => $option === CURLOPT_RESOLVE ? false : curl_setopt( $c, $option, $value );
[$pinned, $sent] = $attempt( $failing );
eq( 'when the pin can\'t be set, the handle never reaches the target and sends no request', array( $pinned, $accepted(), $sent ), array( false, 0, 0 ) );
fclose( $server );
// An IP-literal host is the checked address: no name to pin, and libcurl can't parse an IPv6
// literal as a CURLOPT_RESOLVE host, so the handle connects to it directly over HTTPS only.
$server6 = stream_socket_server( 'tcp://[::1]:0', $errno, $errstr );
$port6   = (int) substr( strrchr( stream_socket_get_name( $server6, false ), ':' ), 1 );
stream_set_blocking( $server6, false );
[$pinned, , $options] = $attempt( null, '::1', null, '::1', $port6 );
eq(
	'a pinned IPv6-literal handle connects to that address with no resolve entry',
	array( $pinned, array_key_exists( CURLOPT_RESOLVE, $options ), $options[ CURLOPT_PROTOCOLS ], $accepted( $server6 ) ),
	array( true, false, CURLPROTO_HTTPS, 1 )
);
fclose( $server6 );

// ---------------------------------------------------------------------------
// Live concurrent curl_multi + Fibers + AbortSignal + streaming + body tests
// ---------------------------------------------------------------------------
$server_script = <<<'PHP'
<?php
$server = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
if (!$server) { exit(1); }
stream_set_blocking($server, false);
$addr = stream_socket_get_name($server, false);
$port = (int) substr(strrchr($addr, ':'), 1);
fwrite(STDOUT, $port . "\n");
fflush(STDOUT);

$clients = [];
while (true) {
	$read = [$server];
	foreach ($clients as $id => $c) {
		if (!$c['headers_done'] || strlen($c['body']) < $c['content_length']) {
			$read[] = $c['sock'];
		}
	}
	$write = null;
	$except = null;
	@stream_select($read, $write, $except, 0, 10000);
	$now = microtime(true);

	if (in_array($server, $read, true)) {
		while (($sock = @stream_socket_accept($server, 0)) !== false) {
			stream_set_blocking($sock, false);
			$clients[(int) $sock] = [
				'sock' => $sock,
				'buf' => '',
				'headers_done' => false,
				'method' => 'GET',
				'path' => '/',
				'headers' => [],
				'content_length' => 0,
				'body' => '',
				'queue' => [],
				'close_after' => false,
			];
		}
	}

	foreach ($clients as $id => &$c) {
		if (in_array($c['sock'], $read, true)) {
			$chunk = @fread($c['sock'], 65536);
			if ($chunk === '' || $chunk === false) {
				if (feof($c['sock'])) {
					@fclose($c['sock']);
					unset($clients[$id]);
					continue;
				}
			} else {
				if (!$c['headers_done']) {
					$c['buf'] .= $chunk;
					$pos = strpos($c['buf'], "\r\n\r\n");
					if ($pos !== false) {
						$head = substr($c['buf'], 0, $pos);
						$c['body'] = substr($c['buf'], $pos + 4);
						$lines = explode("\r\n", $head);
						$parts = explode(' ', array_shift($lines), 3);
						$c['method'] = $parts[0] ?? 'GET';
						$c['path'] = $parts[1] ?? '/';
						foreach ($lines as $line) {
							if (str_contains($line, ':')) {
								[$k, $v] = explode(':', $line, 2);
								$c['headers'][strtolower(trim($k))] = trim($v);
							}
						}
						$c['content_length'] = (int) ($c['headers']['content-length'] ?? 0);
						$c['headers_done'] = true;
					}
				} else {
					$c['body'] .= $chunk;
				}
			}
			if ($c['headers_done'] && strlen($c['body']) >= $c['content_length'] && !$c['close_after']) {
				$body = substr($c['body'], 0, $c['content_length']);
				$parsed = parse_url($c['path']);
				$route = $parsed['path'] ?? '/';
				parse_str($parsed['query'] ?? '', $q);
				$c['close_after'] = true;
				if ($route === '/delay') {
					$ms = max(0, (int) ($q['ms'] ?? 150));
					$payload = json_encode(['tag' => $q['tag'] ?? '', 'ms' => $ms]);
					$resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " . strlen($payload) . "\r\nConnection: close\r\n\r\n" . $payload;
					$c['queue'][] = [$now + ($ms / 1000.0), $resp];
				} elseif ($route === '/stream') {
					$hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
					$chunk1 = "6\r\npart1:\r\n";
					$chunk2 = "6\r\npart2:\r\n";
					$chunk3 = "5\r\npart3\r\n0\r\n\r\n";
					$c['queue'][] = [$now, $hdr . $chunk1];
					$c['queue'][] = [$now + 0.03, $chunk2];
					$c['queue'][] = [$now + 0.06, $chunk3];
				} elseif ($route === '/binary-stream') {
					$hdr = "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
					$part1 = "\xEF\xBB\xBF\xFF\xFE";
					$part2 = "\x00\x80\x81";
					$c['queue'][] = [$now, $hdr . dechex(strlen($part1)) . "\r\n" . $part1 . "\r\n"];
					$c['queue'][] = [$now + 0.04, dechex(strlen($part2)) . "\r\n" . $part2 . "\r\n0\r\n\r\n"];
				} elseif ($route === '/gzip') {
					$plain = 'decoded-gzip-payload-for-route-forwarding';
					$gz = gzencode($plain);
					$resp = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Encoding: gzip\r\nContent-Length: " . strlen($gz) . "\r\nX-Upstream: kept\r\nX-Accel-Redirect: /internal/file\r\nConnection: close\r\n\r\n" . $gz;
					$c['queue'][] = [$now, $resp];
				} elseif ($route === '/no-content') {
					$resp = "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n";
					$c['queue'][] = [$now, $resp];
				} elseif ($route === '/echo') {
					$payload = json_encode([
						'method' => $c['method'],
						'path' => $c['path'],
						'contentType' => $c['headers']['content-type'] ?? null,
						'body' => mb_check_encoding($body, 'UTF-8') ? $body : null,
						'bodyBase64' => base64_encode($body),
					]);
					$resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " . strlen($payload) . "\r\nConnection: close\r\n\r\n" . $payload;
					$c['queue'][] = [$now, $resp];
				} elseif ($route === '/redirect') {
					$to = $q['to'] ?? '/echo';
					$resp = "HTTP/1.1 302 Found\r\nLocation: {$to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
					$c['queue'][] = [$now, $resp];
				} elseif ($route === '/download-redirect') {
					$c['queue'][] = [$now, "HTTP/1.1 302 Found\r\nLocation: /binary-stream\r\nContent-Length: 9\r\nConnection: close\r\n\r\nredirect!"];
				} elseif ($route === '/big') {
					$big = str_repeat('A', 1048576 + 4096);
					$resp = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: " . strlen($big) . "\r\nConnection: close\r\n\r\n" . $big;
					$c['queue'][] = [$now, $resp];
				} elseif ($route === '/slow') {
					$resp = "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nslow";
					$c['queue'][] = [$now + 5.0, $resp];
				} else {
					$resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 7\r\nConnection: close\r\n\r\nmissing";
					$c['queue'][] = [$now, $resp];
				}
			}
		}

		while (!empty($c['queue']) && $c['queue'][0][0] <= $now) {
			$data = $c['queue'][0][1];
			$written = @fwrite($c['sock'], $data);
			if ($written === false) {
				@fclose($c['sock']);
				unset($clients[$id]);
				continue 2;
			}
			if ($written < strlen($data)) {
				$c['queue'][0][1] = substr($data, $written);
				break;
			}
			array_shift($c['queue']);
		}
		if ($c['close_after'] && empty($c['queue'])) {
			@fclose($c['sock']);
			unset($clients[$id]);
		}
	}
	unset($c);
}
PHP;

$pipes = array();
$proc  = proc_open(
	array( PHP_BINARY, '-r', substr( $server_script, 6 ) ),
	array(
		0 => array( 'pipe', 'r' ),
		1 => array( 'pipe', 'w' ),
		2 => array( 'pipe', 'w' ),
	),
	$pipes
);
check( 'local async HTTP test server starts', is_resource( $proc ) );
$test_port = (int) trim( (string) fgets( $pipes[1] ) );
check( 'local async HTTP test server bound a port', $test_port > 0, $test_port );
$test_origin = "https://async-origin.example:{$test_port}";

function apply_filters( string $hook, mixed $value, mixed ...$args ): mixed {
	return match ( true ) {
		'sp_fetch_resolve' === $hook && 'async-origin.example' === $args[0] => array( '127.0.0.1' ),
		'sp_fetch_allow_address' === $hook => $value || ( 'async-origin.example' === $args[1] && '127.0.0.1' === $args[0] ),
		default => $value,
	};
}

Fetch::$configure_curl = static function ( \CurlHandle $curl, string $url ): void {
	$target = (string) preg_replace( '#\Ahttps://async-origin\.example:#', 'http://async-origin.example:', $url );
	curl_setopt( $curl, CURLOPT_URL, $target );
	curl_setopt( $curl, CURLOPT_PROTOCOLS, CURLPROTO_HTTP | CURLPROTO_HTTPS );
};

try {
	// The download proxy uses the same pinned transport, but verifies the full file before responding.
	$binary = "\xEF\xBB\xBF\xFF\xFE\x00\x80\x81";
	$digest = hash( 'sha256', $binary );
	ob_start();
	$download = RemoteDownload::open( "$test_origin/download-redirect", strlen( $binary ), $digest );
	$before   = ob_get_contents();
	$download();
	eq( 'a redirect body is ignored and binary chunks are emitted only by the verified stream', array( $before, ob_get_clean() ), array( '', $binary ) );

	$big         = str_repeat( 'A', Fetch::MAX_BODY + 4096 );
	$body_hash   = hash_init( 'sha256' );
	$largest     = 0;
	$body_digest = hash( 'sha256', $big );
	ob_start(
		static function ( string $bytes ) use ( $body_hash, &$largest ): string {
			hash_update( $body_hash, $bytes );
			$largest = max( $largest, strlen( $bytes ) );
			return '';
		},
		65536
	);
	( RemoteDownload::open( "$test_origin/big", strlen( $big ), $body_digest ) )();
	ob_end_flush();
	eq( 'verified files can exceed the JS fetch body limit', hash_final( $body_hash ), $body_digest );
	check( 'the output buffer receives bounded chunks even for large files', $largest <= 65536, $largest );

	$redirect = "$test_origin/redirect?to=";
	$chain    = '/binary-stream';
	for ( $i = 0; $i <= Fetch::MAX_REDIRECTS; ++$i ) {
		$chain = '/redirect?to=' . rawurlencode( $chain );
	}
	foreach ( array(
		'credentials'     => array( str_replace( 'https://', 'https://user@', $test_origin ) . '/binary-stream', strlen( $binary ), $digest ),
		'HTTP downgrade'  => array( $redirect . rawurlencode( "http://async-origin.example:$test_port/binary-stream" ), strlen( $binary ), $digest ),
		'private address' => array( $redirect . rawurlencode( "https://127.0.0.1:$test_port/binary-stream" ), strlen( $binary ), $digest ),
		'redirect limit'  => array( $test_origin . $chain, strlen( $binary ), $digest ),
		'wrong hash'      => array( "$test_origin/binary-stream", strlen( $binary ), hash( 'sha256', 'other' ) ),
		'short response'  => array( "$test_origin/binary-stream", strlen( $binary ) + 1, $digest ),
		'oversize chunk'  => array( "$test_origin/binary-stream", strlen( $binary ) - 1, $digest ),
		'HTTP error'      => array( "$test_origin/missing", 7, hash( 'sha256', 'missing' ) ),
	) as $case => $args ) {
		ob_start();
		try {
			RemoteDownload::open( ...$args );
			$error = null;
		} catch ( \SpacePress\HttpError $e ) {
			$error = array( $e->status, $e->errorCode, $e->getPrevious() );
		}
		eq( "a proxied download rejects $case before emitting bytes", array( ob_get_clean(), $error ), array( '', array( 502, 'download_unavailable', null ) ) );
	}

	$started_provider = false;
	try {
		VerifiedDownload::open(
			VerifiedDownload::MAX_BYTES + 1,
			$digest,
			static function () use ( &$started_provider ): void {
				$started_provider = true;
			}
		);
		$limit = null;
	} catch ( \SpacePress\HttpError $e ) {
		$limit = $e->errorCode;
	}
	eq( 'the spool cap is checked before starting a provider download', array( $limit, $started_provider ), array( 'download_unavailable', false ) );

	problem(
		'a provider failure after writing the last byte prevents publication',
		static fn () => VerifiedDownload::open(
			strlen( $binary ),
			$digest,
			static function ( callable $write ) use ( $binary ): void {
				$write( $binary );
				throw new \RuntimeException( 'provider failed' );
			}
		),
		502,
		'download_unavailable'
	);

	// 1. Concurrent Promise.all([fetch(a), fetch(b), fetch(c)]) executes in parallel.
	$started    = microtime( true );
	$concurrent = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				$responses = JsJobs::await(
					JsPromise::staticCall(
						'all',
						array(
							new JsArray(
								array(
									Fetch::call( $test_origin . '/delay?ms=160&tag=a' ),
									Fetch::call( $test_origin . '/delay?ms=160&tag=b' ),
									Fetch::call( $test_origin . '/delay?ms=160&tag=c' ),
								)
							),
						)
					)
				);
				$bodies    = JsJobs::await(
					JsPromise::staticCall(
						'all',
						array(
							new JsArray(
								array_map(
									static fn ( FetchResponse $res ): JsPromise => $res->json(),
									$responses->a
								)
							),
						)
					)
				);
				return array_map( static fn ( $obj ) => $obj->p['tag'], $bodies->a );
			}
		),
		array()
	);
	$elapsed_ms = ( microtime( true ) - $started ) * 1000.0;
	eq( 'Promise.all([fetch(a), fetch(b), fetch(c)]) returns all 3 bodies in order', $concurrent, array( 'a', 'b', 'c' ) );
	check(
		'three 160ms fetches execute concurrently in one curl_multi loop (wall time < 380ms)',
		$elapsed_ms < 380.0,
		round( $elapsed_ms, 1 ) . 'ms'
	);

	// 2. try { await fetch(badUrl); } catch (e) catches TypeError for scheme/SSRF/DNS/redirect/size failures.
	$caught_errors = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				$cases = array(
					'scheme'   => static fn () => Fetch::call( 'http://example.com/' ),
					'ssrf'     => static fn () => Fetch::call( 'https://127.0.0.1/' ),
					'dns'      => static fn () => Fetch::call( 'https://nonexistent.invalid/' ),
					'redirect' => static fn () => Fetch::call( $test_origin . '/redirect?to=/echo', array( 'redirect' => 'error' ) ),
					'big'      => static function () use ( $test_origin ) {
						$res = JsJobs::await( Fetch::call( $test_origin . '/big' ) );
						return $res->text();
					},
				);
				$out   = array();
				foreach ( $cases as $label => $fn ) {
					try {
						JsJobs::await( $fn() );
						$out[ $label ] = 'ok';
					} catch ( JsError $e ) {
						$out[ $label ] = array( $e->jsName, $e->errorCode );
					}
				}
				return $out;
			}
		),
		array()
	);
	eq(
		'fetch() policy, DNS, redirect, and size-limit failures throw catchable TypeError JsError',
		$caught_errors,
		array(
			'scheme'   => array( 'TypeError', 'sp_fetch_scheme_denied' ),
			'ssrf'     => array( 'TypeError', 'sp_fetch_address_denied' ),
			'dns'      => array( 'TypeError', 'sp_fetch_upstream_unavailable' ),
			'redirect' => array( 'TypeError', 'sp_fetch_redirect_denied' ),
			'big'      => array( 'TypeError', 'sp_fetch_response_too_large' ),
		)
	);

	// 3. AbortSignal: pre-aborted, in-flight AbortController.abort(), and AbortSignal.timeout().
	$abort_started = microtime( true );
	$abort_results = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				$out = array();
				// Pre-aborted signal.
				try {
					JsJobs::await( Fetch::call( $test_origin . '/echo', array( 'signal' => JsAbortSignal::aborted() ) ) );
					$out['pre'] = 'ok';
				} catch ( JsError $e ) {
					$out['pre'] = $e->jsName;
				}
				// In-flight AbortController triggered via timer.
				$controller = new JsAbortController();
				$listener   = static function (): void {};
				$controller->signal->addEventListener( 'abort', $listener );
				Timers::set(
					static function () use ( $controller, $listener ): void {
						eq(
							'listener inspection exposes the user callback but keeps in-flight fetch cancellation private',
							Module::get( 'events' )->call( 'getEventListeners', array( $controller->signal, 'abort' ) )->a,
							array( $listener )
						);
						$controller->abort();
					},
					50,
					array(),
					'test',
					true
				);
				try {
					JsJobs::await( Fetch::call( $test_origin . '/slow', array( 'signal' => $controller->signal ) ) );
					$out['controller'] = 'ok';
				} catch ( JsError $e ) {
					$out['controller'] = $e->jsName;
				}
				// In-flight AbortSignal.timeout().
				try {
					JsJobs::await( Fetch::call( $test_origin . '/slow', array( 'signal' => JsAbortSignal::timeout( 50 ) ) ) );
					$out['timeout'] = 'ok';
				} catch ( JsError $e ) {
					$out['timeout'] = $e->jsName;
				}
				return $out;
			}
		),
		array()
	);
	$abort_ms      = ( microtime( true ) - $abort_started ) * 1000.0;
	eq(
		'AbortSignal rejects pre-aborted, controller-aborted, and timeout-aborted fetches',
		$abort_results,
		array(
			'pre'        => 'AbortError',
			'controller' => 'AbortError',
			'timeout'    => 'TimeoutError',
		)
	);
	check(
		'aborted /slow fetches return promptly without waiting for the 5s server delay',
		$abort_ms < 1000.0,
		round( $abort_ms, 1 ) . 'ms'
	);

	// 4. Streaming res.body (ReadableStream fed by CURLOPT_WRITEFUNCTION).
	$stream_chunks = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				$res    = JsJobs::await( Fetch::call( $test_origin . '/stream' ) );
				$body   = $res->body();
				$reader = $body->getReader();
				$chunks = array();
				while ( true ) {
					$step = JsJobs::await( $reader->p['read']() );
					if ( $step->p['done'] ) {
						break;
					}
					$chunk = $step->p['value'];
					assert( $chunk instanceof JsTypedArray );
					$chunks[] = JsText::decode( $chunk->bytes() );
				}
				return array(
					'chunks'   => $chunks,
					'joined'   => implode( '', $chunks ),
					'bodyUsed' => $res->bodyUsed(),
				);
			}
		),
		array()
	);
	eq( 'res.body streams the full body across multiple chunks', $stream_chunks['joined'], 'part1:part2:part3' );
	check( 'res.body yields multiple streamed chunks progressively', count( $stream_chunks['chunks'] ) >= 2, $stream_chunks['chunks'] );
	eq( 'res.bodyUsed is true after reading res.body', $stream_chunks['bodyUsed'], true );

	// 5. FormData, Blob, and Uint8Array request bodies.
	$body_results = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				$form = new JsFormData();
				$form->append( 'field', 'hello' );
				$form->append( 'upload', new JsBlob( 'file-bytes', 'text/plain', null, 0, array( 10 ) ), 'note.txt' );
				$r_form = JsJobs::await(
					Fetch::call(
						$test_origin . '/echo',
						array(
							'method' => 'POST',
							'body'   => $form,
						)
					)
				);
				$j_form = JsJobs::await( $r_form->json() );

				$blob   = new JsBlob( '{"k":"v"}', 'application/json', null, 0, array( 9 ) );
				$r_blob = JsJobs::await(
					Fetch::call(
						$test_origin . '/echo',
						array(
							'method' => 'POST',
							'body'   => $blob,
						)
					)
				);
				$j_blob = JsJobs::await( $r_blob->json() );

				$bytes   = JsTypedArray::fromBytes( "\x00\x01\x02\xff" );
				$r_bytes = JsJobs::await(
					Fetch::call(
						$test_origin . '/echo',
						array(
							'method' => 'POST',
							'body'   => $bytes,
						)
					)
				);
				$j_bytes = JsJobs::await( $r_bytes->json() );

				return array(
					'formContentType' => str_starts_with( (string) $j_form->p['contentType'], 'multipart/form-data; boundary=' ),
					'formHasField'    => str_contains( (string) $j_form->p['body'], "name=\"field\"\r\n\r\nhello\r\n" ),
					'formHasFile'     => str_contains( (string) $j_form->p['body'], "name=\"upload\"; filename=\"note.txt\"\r\nContent-Type: text/plain\r\n\r\nfile-bytes\r\n" ),
					'blobContentType' => $j_blob->p['contentType'],
					'blobBody'        => $j_blob->p['body'],
					'uint8Base64'     => $j_bytes->p['bodyBase64'],
					'uint8CT'         => $j_bytes->p['contentType'],
				);
			}
		),
		array()
	);
	eq(
		'FormData, Blob, and Uint8Array bodies are sent intact with proper Content-Type',
		$body_results,
		array(
			'formContentType' => true,
			'formHasField'    => true,
			'formHasFile'     => true,
			'blobContentType' => 'application/json',
			'blobBody'        => '{"k":"v"}',
			'uint8Base64'     => base64_encode( "\x00\x01\x02\xff" ),
			'uint8CT'         => null,
		)
	);

	// 6. FetchResponse body consumption state: no fresh stream after text(), locked != bodyUsed, null body reusable.
	$response_state = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				// String-backed response: reading text() prevents body() from exposing a fresh readable stream.
				$r_str     = FetchResponse::from( 'hello' );
				$first     = JsJobs::await( $r_str->text() );
				$after_rd  = $r_str->body()->getReader();
				$after_res = JsJobs::await( $after_rd->p['read']() );

				// Locked but unread stream: bodyUsed is false, text() rejects while locked, succeeds after releaseLock().
				$r_lock      = FetchResponse::from( 'locked-ok' );
				$lock_rd     = $r_lock->body()->getReader();
				$used_locked = $r_lock->bodyUsed();
				$locked_err  = '';
				try {
					JsJobs::await( $r_lock->text() );
				} catch ( JsError $e ) {
					$locked_err = $e->jsName;
				}
				$lock_rd->p['releaseLock']();
				$after_unlock = JsJobs::await( $r_lock->text() );

				// Starting a pipe disturbs the body even if the destination cannot take a single chunk.
				$piped    = FetchResponse::from( 'unused' );
				$dest     = new JsWritableStream();
				$pipe_err = '';
				JsJobs::await( $dest->close() );
				try {
					JsJobs::await( $piped->body()->pipeTo( $dest, new JsObject( array( 'preventCancel' => true ) ) ) );
				} catch ( JsError $e ) {
					$pipe_err = $e->jsName;
				}

				// Null body (204): reusable across text() calls; empty non-null string body: one-shot.
				$r_204      = JsJobs::await( Fetch::call( $test_origin . '/no-content' ) );
				$nc_1       = JsJobs::await( $r_204->text() );
				$nc_used    = $r_204->bodyUsed();
				$nc_2       = JsJobs::await( $r_204->text() );
				$r_empty    = FetchResponse::from( '' );
				$empty_1    = JsJobs::await( $r_empty->text() );
				$empty_used = $r_empty->bodyUsed();
				$empty_err  = '';
				try {
					JsJobs::await( $r_empty->text() );
				} catch ( JsError $e ) {
					$empty_err = $e->jsName;
				}

				return array(
					'first'        => $first,
					'afterDone'    => $after_res->p['done'],
					'usedLocked'   => $used_locked,
					'lockedErr'    => $locked_err,
					'afterUnlock'  => $after_unlock,
					'failedPipe'   => array( $pipe_err, $piped->bodyUsed(), $piped->body()->locked() ),
					'nc'           => array( $nc_1, $nc_used, $nc_2 ),
					'emptyOneShot' => array( $empty_1, $empty_used, $empty_err ),
				);
			}
		),
		array()
	);
	eq(
		'FetchResponse bodyUsed, stream sharing, lock handling, and null-body reuse match WHATWG Fetch',
		$response_state,
		array(
			'first'        => 'hello',
			'afterDone'    => true,
			'usedLocked'   => false,
			'lockedErr'    => 'TypeError',
			'afterUnlock'  => 'locked-ok',
			'failedPipe'   => array( 'TypeError', true, false ),
			'nc'           => array( '', false, '' ),
			'emptyOneShot' => array( '', true, 'TypeError' ),
		)
	);

	// 7. JsFormData live iteration and streaming byte-limit enforcement during encode().
	$live_form = new JsFormData();
	$live_form->append( 'a', '1' );
	$live_form->append( 'b', '2' );
	$seen_foreach = array();
	$live_form->forEach(
		static function ( mixed $val, string $name, JsFormData $fd ) use ( &$seen_foreach ): void {
			$seen_foreach[] = $name . '=' . $val;
			if ( 'a' === $name ) {
				$fd->delete( 'b' );
				$fd->append( 'c', '3' );
			}
		}
	);
	$live_iter = new JsFormData();
	$live_iter->append( 'a', '1' );
	$live_iter->append( 'b', '2' );
	$seen_keys = array();
	foreach ( $live_iter->keysIterator() as $k ) {
		$seen_keys[] = $k;
		if ( 'a' === $k ) {
			$live_iter->delete( 'b' );
			$live_iter->append( 'c', '3' );
		}
	}
	eq( 'JsFormData::forEach observes mutations to the live entry list', $seen_foreach, array( 'a=1', 'c=3' ) );
	eq( 'JsFormData::keysIterator observes mutations to the live entry list', $seen_keys, array( 'a', 'c' ) );

	$huge_blob = new JsBlob( str_repeat( 'X', 200000 ), 'application/octet-stream', 'big.bin', 0, array( 200000 ) );
	$huge_form = new JsFormData();
	for ( $i = 0; $i < 20; $i++ ) {
		$huge_form->append( 'file', $huge_blob );
	}
	$huge_code = '';
	try {
		$huge_form->encode( Fetch::MAX_BODY );
	} catch ( JsError $e ) {
		$huge_code = (string) $e->errorCode;
	}
	eq( 'JsFormData::encode enforces upload byte limit before copying oversized parts', $huge_code, 'sp_fetch_payload_too_large' );

	// 8. App::serveRoute keeps the fetch scheduler alive for streaming returns and preserves raw binary bytes + BOM.
	$route_store = new class() implements Store {
		public function transaction( callable $fn ): mixed {
			return $fn();
		}
		public function afterCommit( callable $fn ): void {
			$fn();
		}
		public function applySystemStatements( array $statements ): void {}
		public function select( string $collection, array $q ): array {
			return array();
		}
		public function insert( string $collection, array $values ): int|string {
			return 0;
		}
		public function update( string $collection, int|string $pk, array $values ): void {}
		public function delete( string $collection, int|string $pk ): void {}
		public function dialect(): Dialect {
			return Dialect::mysqlOnSqlite();
		}
		public function source( string $collection ): Source {
			throw new \LogicException( 'unused' );
		}
		public function readGuards( string $collection, Viewer $viewer, bool $forSelect = false ): array {
			return array();
		}
		public function showsUnique( string $collection, string $column, Viewer $viewer ): bool {
			return false;
		}
		public function globalRead( string $name ): ?array {
			return null;
		}
		public function globalWrite( string $name, array $values ): void {}
		public function revisions( string $collection, int|string $pk ): array {
			return array();
		}
		public function revisionWrite( string $collection, int|string $pk, array $encodedRow, ?int $userId, array $meta = array() ): void {}
		public function revision( string $collection, int|string $pk, int $revisionId, bool $byVersion = false ): ?array {
			return null;
		}
		public function promoteDue( string $collection, string $nowIso ): array {
			return array();
		}
		public function mapError( \Throwable $e ): \Throwable {
			return $e;
		}
	};
	$route_auth  = new class() implements Auth {
		public function resolve( array $headers ): ?array {
			return null;
		}
		public function user( int $id ): ?array {
			return null;
		}
	};
	$route_media = new class() implements Media {
		public function upload( string $tmpPath, string $filename, ?array $user, ?string $alt = null ): array {
			return array();
		}
		public function get( int $id ): ?array {
			return null;
		}
		public function getMany( array $ids ): array {
			return array();
		}
		public function list( array $opts ): array {
			return array();
		}
		public function delete( int $id ): void {}
		public function update( int $id, array $patch ): ?array {
			return null;
		}
	};
	if ( ! function_exists( '\\SpacePressApp\\route__stream_binary_proxy' ) ) {
		// phpcs:ignore Squiz.PHP.Eval.Discouraged -- Register a test route handler in the SpacePressApp namespace.
		eval(
			'namespace SpacePressApp; function route__stream_binary_proxy($req, $ctx) { return \\SpacePress\\JsJobs::run(static fn () => \\SpacePress\\JsJobs::async(static fn () => \\SpacePress\\JsJobs::await(\\SpacePress\\Fetch::call($req->p["headers"]->p["x-target"]))), array()); }'
		);
	}
	$route_app                                = App::boot( sys_get_temp_dir(), new Schema( array() ), $route_store, $route_auth, $route_media );
	[$proxy_status, $proxy_headers, $proxy_b] = $route_app->serveRoute(
		array(
			'name'   => 'stream_proxy',
			'params' => array(),
			'route'  => array(
				'handler' => 'route__stream_binary_proxy',
				'access'  => array( 'role' => 'anyone' ),
			),
		),
		'GET',
		'/proxy',
		'',
		'',
		array( 'X-Target' => $test_origin . '/binary-stream' ),
		null,
		'https://site.example/proxy'
	);
	eq( 'App::serveRoute returns 200 for a route returning an in-flight streaming FetchResponse', $proxy_status, 200 );
	eq( 'App::serveRoute preserves raw binary bytes and UTF-8 BOM without UTF-8 decoding', bin2hex( $proxy_b ), bin2hex( "\xEF\xBB\xBF\xFF\xFE\x00\x80\x81" ) );

	// Run the same verified proxy through a compiled route's nested JavaScript objects.
	if ( ! function_exists( '\\SpacePressApp\\route__attachment' ) ) {
		// phpcs:ignore Squiz.PHP.Eval.Discouraged -- Register a fixture handler in the SpacePressApp namespace.
		eval(
			'namespace SpacePressApp; function route__attachment($req) { return new \SpacePress\JsObject(["download" => new \SpacePress\JsObject(json_decode($req->p["body"], true))]); }'
		);
	}
	$path = "/downloads/$digest/example.bin";
	[$status, $headers, $stream] = $route_app->serveRoute(
		array(
			'name'   => 'attachment',
			'params' => array(),
			'route'  => array(
				'handler' => 'route__attachment',
				'access'  => array( 'allow' => true ),
			),
		),
		'GET',
		$path,
		'',
		json_encode(
			array(
				'filename' => 'example.bin',
				'size'     => strlen( $binary ),
				'sha256'   => $digest,
				'url'      => "$test_origin/binary-stream",
			)
		),
		array(),
		null,
		'https://site.example' . $path
	);
	ob_start();
	\SpacePress\Response::emit( $stream );
	eq( 'a proxied route streams verified binary bytes under the pinned attachment name', array( $status, $headers['Content-Disposition'], ob_get_clean() ), array( 200, 'attachment; filename="example.bin"', $binary ) );

	// 8b. Atomic filters forwarded headers without changing the headers visible to fetch().
	define( 'IS_ATOMIC', true );
	$gzip_direct = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				$res = JsJobs::await( Fetch::call( $test_origin . '/gzip' ) );
				return array(
					'encoding' => $res->headers->get( 'content-encoding' ),
					'length'   => $res->headers->get( 'content-length' ),
					'upstream' => $res->headers->get( 'x-upstream' ),
					'redirect' => $res->headers->get( 'x-accel-redirect' ),
					'body'     => JsJobs::await( $res->text() ),
				);
			}
		),
		array()
	);
	eq(
		'direct fetch() decodes gzip body while exposing wire headers on response.headers',
		array(
			$gzip_direct['encoding'],
			ctype_digit( (string) $gzip_direct['length'] ),
			$gzip_direct['upstream'],
			$gzip_direct['redirect'],
			$gzip_direct['body'],
		),
		array( 'gzip', true, 'kept', '/internal/file', 'decoded-gzip-payload-for-route-forwarding' )
	);
	[$gz_status, $gz_headers, $gz_body] = $route_app->serveRoute(
		array(
			'name'   => 'gzip_proxy',
			'params' => array(),
			'route'  => array(
				'handler' => 'route__stream_binary_proxy',
				'access'  => array( 'role' => 'anyone' ),
			),
		),
		'GET',
		'/gzip-proxy',
		'',
		'',
		array( 'X-Target' => $test_origin . '/gzip' ),
		null,
		'https://site.example/gzip-proxy'
	);
	$gz_headers_lower                   = array_change_key_case( $gz_headers, CASE_LOWER );
	eq(
		'Atomic routes strip internal redirects and stale gzip headers when forwarding a fetched response',
		array(
			$gz_status,
			$gz_body,
			array_key_exists( 'x-accel-redirect', $gz_headers_lower ),
			array_key_exists( 'content-encoding', $gz_headers_lower ),
			array_key_exists( 'content-length', $gz_headers_lower ),
			$gz_headers_lower['content-type'] ?? null,
			$gz_headers_lower['x-upstream'] ?? null,
		),
		array( 200, 'decoded-gzip-payload-for-route-forwarding', false, false, false, 'text/plain', 'kept' )
	);
	$authored_route = FetchResponse::from(
		'hello',
		array(
			'headers' => array(
				'content-length' => '5',
				'x-custom'       => '1',
			),
		)
	)->to_route_array();
	eq(
		'authored FetchResponse::from keeps explicit headers in to_route_array()',
		$authored_route['headers'],
		array(
			'content-length' => '5',
			'x-custom'       => '1',
		)
	);

	// 9. Nested Html::component keeps the fetch scheduler alive until placed children finish reading streamed bodies.
	$child_component  = static fn ( JsObject $props ): JsPromise => JsJobs::async(
		static fn (): Html => Html::element( 'span', array(), JsJobs::await( $props->p['res']->text() ) )
	);
	$parent_component = static fn ( JsObject $props ): JsPromise => JsJobs::async(
		static function () use ( $test_origin, $child_component ): Html {
			$res = JsJobs::await( Fetch::call( $test_origin . '/stream' ) );
			return Html::element( 'div', array(), Html::component( $child_component, new JsObject( array( 'res' => $res ) ) ) );
		}
	);
	$rendered_nested  = Html::component( $parent_component, new JsObject() )->html();
	eq( 'nested Html::component reads an in-flight streamed FetchResponse from its parent', $rendered_nested, '<div><span>part1:part2:part3</span></div>' );

	// 10. Due timer chains do not starve pending fetches, and timer waits behind fetches respect SP_TIMER_BUDGET_MS.
	$chain_result = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				$done  = false;
				$ticks = 0;
				$step  = null;
				$step  = static function () use ( &$done, &$ticks, &$step ): void {
					++$ticks;
					usleep( 2000 );
					if ( ! $done && $ticks < 60 ) {
						Timers::set( $step, 0, array(), 'chain', true );
					}
				};
				Timers::set( $step, 0, array(), 'chain', true );
				$res  = JsJobs::await( Fetch::call( $test_origin . '/delay?ms=30&tag=interleaved' ) );
				$json = JsJobs::await( $res->json() );
				$done = true;
				return array(
					'tag'   => $json->p['tag'],
					'ticks' => $ticks,
				);
			}
		),
		array()
	);
	eq( 'pending fetch completes while due timer callbacks run', $chain_result['tag'], 'interleaved' );
	check( 'fetch was serviced before the timer chain hit its 60-step cap', $chain_result['ticks'] < 60, $chain_result['ticks'] );

	$prev_budget = getenv( 'SP_TIMER_BUDGET_MS' );
	putenv( 'SP_TIMER_BUDGET_MS=5' );
	try {
		// Pending timer waiting behind a slow fetch enforces the timer budget.
		$budget_error = '';
		try {
			Timers::run(
				static fn () => JsJobs::run(
					static fn () => JsJobs::async(
						static function () use ( $test_origin ): void {
							$fetch_p = Fetch::call( $test_origin . '/delay?ms=120&tag=slow' );
							$timer_p = new JsPromise();
							Timers::set(
								static function () use ( $timer_p ): void {
									$timer_p->resolve( 'late' );
								},
								30,
								array(),
								'budget-test',
								true
							);
							JsJobs::await( $timer_p );
							JsJobs::await( $fetch_p );
						}
					),
					array()
				)
			);
		} catch ( JsError $e ) {
			$budget_error = $e->jsName;
		}
		eq( 'timer wait behind a pending fetch is refused when SP_TIMER_BUDGET_MS is exceeded', $budget_error, 'RangeError' );

		// A fetch with NO pending timer is NOT charged against SP_TIMER_BUDGET_MS.
		$fetch_only = Timers::run(
			static fn () => JsJobs::run(
				static fn () => JsJobs::async(
					static function () use ( $test_origin ): string {
						$res = JsJobs::await( Fetch::call( $test_origin . '/delay?ms=30&tag=notimer' ) );
						return (string) JsJobs::await( $res->json() )->p['tag'];
					}
				),
				array()
			)
		);
		eq( 'fetch without pending timers does not charge SP_TIMER_BUDGET_MS', $fetch_only, 'notimer' );
	} finally {
		putenv( false === $prev_budget ? 'SP_TIMER_BUDGET_MS' : 'SP_TIMER_BUDGET_MS=' . $prev_budget );
	}

	// 11. CWE-863: Honor WordPress WP_HTTP_BLOCK_EXTERNAL / WP_ACCESSIBLE_HOSTS on initial requests and redirects.
	if ( ! defined( 'WP_HTTP_BLOCK_EXTERNAL' ) ) {
		define( 'WP_HTTP_BLOCK_EXTERNAL', true );
	}
	if ( ! defined( 'WP_ACCESSIBLE_HOSTS' ) ) {
		define( 'WP_ACCESSIBLE_HOSTS', 'async-origin.example,*.allowed.example' );
	}
	if ( ! class_exists( 'WP_Http', false ) ) {
		// Minimal WordPress WP_Http::block_request() equivalent for standalone PHP testing.
		class WP_Http {
			public function block_request( string $uri ): bool {
				if ( ! defined( 'WP_HTTP_BLOCK_EXTERNAL' ) || ! WP_HTTP_BLOCK_EXTERNAL ) {
					return false;
				}
				$check = parse_url( $uri );
				if ( ! is_array( $check ) || ! isset( $check['host'] ) ) {
					return true;
				}
				if ( ! defined( 'WP_ACCESSIBLE_HOSTS' ) ) {
					return true;
				}
				$accessible = preg_split( '|,\s*|', (string) WP_ACCESSIBLE_HOSTS );
				if ( str_contains( (string) WP_ACCESSIBLE_HOSTS, '*' ) ) {
					$patterns = array();
					foreach ( $accessible as $host ) {
						$patterns[] = str_replace( '\*', '.+', preg_quote( $host, '/' ) );
					}
					return ! preg_match( '/^(' . implode( '|', $patterns ) . ')$/i', $check['host'] );
				}
				return ! in_array( $check['host'], $accessible, true );
			}
		}
	}

	Fetch::$resolver = static fn ( string $host ): array => match ( $host ) {
		'blocked.example', 'api.allowed.example' => array( '93.184.216.34' ),
		default => array(),
	};
	try {
		// First exercise the direct `class_exists( '\WP_Http', false )` path before `_wp_http_get_object` exists.
		$wp_target_check = static function ( string $url ): array|string {
			try {
				return Fetch::target( $url );
			} catch ( JsError $e ) {
				return array( $e->jsName, $e->errorCode );
			}
		};
		eq(
			'WP_HTTP_BLOCK_EXTERNAL blocks non-allowlisted hosts and permits WP_ACCESSIBLE_HOSTS via WP_Http',
			array(
				$wp_target_check( 'https://blocked.example/secret' ),
				$wp_target_check( 'https://BLOCKED.example./secret' ),
				$wp_target_check( 'https://api.allowed.example/ok' ),
				$wp_target_check( 'https://API.allowed.example./ok' ),
			),
			array(
				array( 'TypeError', 'sp_fetch_blocked_host' ),
				array( 'TypeError', 'sp_fetch_blocked_host' ),
				array( 'api.allowed.example', 443, '93.184.216.34' ),
				array( 'api.allowed.example', 443, '93.184.216.34' ),
			)
		);
	} finally {
		Fetch::$resolver = null;
	}

	if ( ! function_exists( '_wp_http_get_object' ) ) {
		function _wp_http_get_object(): \WP_Http {
			static $http = null;
			if ( null === $http ) {
				$http = new \WP_Http();
			}
			return $http;
		}
	}

	$block_external_results = JsJobs::run(
		static fn () => JsJobs::async(
			static function () use ( $test_origin ): array {
				$out = array();
				// Allowlisted host on initial request succeeds.
				$ok             = JsJobs::await( Fetch::call( $test_origin . '/echo' ) );
				$out['allowed'] = $ok->status;

				// Non-allowlisted host on initial request is refused before connecting.
				try {
					JsJobs::await( Fetch::call( 'https://blocked.example/secret' ) );
					$out['blockedInitial'] = 'ok';
				} catch ( JsError $e ) {
					$out['blockedInitial'] = array( $e->jsName, $e->errorCode );
				}

				// Allowlisted host redirecting to a non-allowlisted host is refused on the redirect hop.
				try {
					JsJobs::await( Fetch::call( $test_origin . '/redirect?to=' . rawurlencode( 'https://blocked.example/secret' ) ) );
					$out['blockedRedirect'] = 'ok';
				} catch ( JsError $e ) {
					$out['blockedRedirect'] = array( $e->jsName, $e->errorCode );
				}

				// Allowlisted host redirecting to an allowlisted host succeeds.
				$redir_ok               = JsJobs::await( Fetch::call( $test_origin . '/redirect?to=/echo' ) );
				$out['allowedRedirect'] = array( $redir_ok->status, $redir_ok->redirected );

				return $out;
			}
		),
		array()
	);
	eq(
		'WP_HTTP_BLOCK_EXTERNAL blocks non-allowlisted initial and redirected hosts while permitting WP_ACCESSIBLE_HOSTS',
		$block_external_results,
		array(
			'allowed'         => 200,
			'blockedInitial'  => array( 'TypeError', 'sp_fetch_blocked_host' ),
			'blockedRedirect' => array( 'TypeError', 'sp_fetch_blocked_host' ),
			'allowedRedirect' => array( 200, true ),
		)
	);
} finally {
	Fetch::$configure_curl = null;
	Fetch::reset();
	foreach ( $pipes as $pipe ) {
		if ( is_resource( $pipe ) ) {
			fclose( $pipe );
		}
	}
	if ( is_resource( $proc ) ) {
		proc_terminate( $proc );
		proc_close( $proc );
	}
}

finish( 'fetch' );
