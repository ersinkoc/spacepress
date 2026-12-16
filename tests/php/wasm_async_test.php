<?php

declare(strict_types=1);

namespace SpacePress;

// On native PHP, expose Playground's extension only to this test process.
if ( ! \extension_loaded( 'wasm_memory_storage' ) ) {
	function extension_loaded( string $name ): bool {
		return 'wasm_memory_storage' === $name || \extension_loaded( $name );
	}
}

require __DIR__ . '/../../runtime/SpacePress/bootstrap.php';
require __DIR__ . '/harness.php';

$page = static fn ( JsObject $props ): JsPromise => JsJobs::async(
	static function ( string $title ): Html {
		eq( 'Playground renders outside a Fiber', \Fiber::getCurrent(), null );
		$pending = new JsPromise();
		JsJobs::enqueue( static fn () => $pending->resolve( $title ) );
		return Html::element( 'h1', array(), JsJobs::await( $pending ) );
	},
	array( $props->p['title'] )
);
eq( 'an async page renders its awaited result', Html::component( $page, new JsObject( array( 'title' => 'Tasks' ) ) )->html(), '<h1>Tasks</h1>' );

$reason = JsJobs::run(
	static fn () => JsJobs::async( static fn () => JsJobs::await( JsPromise::rejected( 'no tasks' ) ) )
		->then( null, static fn ( $error ) => $error ),
	array()
);
eq( 'the caller can handle an awaited rejection', $reason, 'no tasks' );

$thenable = new JsObject( array( 'then' => static fn ( $resolve ) => $resolve( 'Tasks' ) ) );
eq( 'idle Playground await adopts thenables', JsJobs::run( static fn () => JsJobs::await( $thenable ), array() ), 'Tasks' );
eq( 'the synchronous await shortcut adopts thenables', JsJobs::run( static fn () => JsJobs::sync( $thenable ), array() ), 'Tasks' );
finish( 'wasm_async' );
