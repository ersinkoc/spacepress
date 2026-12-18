<?php

declare(strict_types=1);

/*
 * Parity harness for SpacePress\Js: every case is a JS expression plus the PHP call the
 * compiler would emit for it. All JS runs in one `node` process (TZ=UTC); results
 * are compared with a typed comparison (NaN, ±Infinity and -0 are explicit).
 *
 * Strings: the runtime indexes by UTF-16 code unit, like JS, so astral cases are
 * plain native JS. A lone surrogate can't exist in PHP's UTF-8 strings (it becomes
 * U+FFFD); the one case that produces them maps the JS result through TextEncoder.
 */

require __DIR__ . '/../../runtime/SpacePress/bootstrap.php';

use SpacePress\Js;
use SpacePress\JsError;
use SpacePress\JsArray;
use SpacePress\JsObject;

function jsValue( mixed $value ): mixed {
	return \SpacePress\Seam::toJs( $value, array( 'type' => 'json' ) ); }

// Other WordPress plugins may change this setting; SpacePress strings remain UTF-8.
mb_internal_encoding( 'ISO-8859-1' );

$re = Js::re( ... );

$cases = array(
	array(
		'["".repeat(1e19), "".repeat(1e100), "".repeat(1e300), "".repeat(-0.5), "x".repeat(NaN), "x".repeat(2.9)]',
		fn () => array( Js::repeat( '', 1e19 ), Js::repeat( '', 1e100 ), Js::repeat( '', 1e300 ), Js::repeat( '', -0.5 ), Js::repeat( 'x', NAN ), Js::repeat( 'x', 2.9 ) ),
	),
	array(
		'(() => { const r = /a/y; r.lastIndex = 1; const a = "baa".replace(r, "X"); const b = r.lastIndex; const g = /a/gy; g.lastIndex = 4; return [a, b, "aaba".replaceAll(g, "X"), g.lastIndex]; })()',
		function () use ( $re ) {
			$r            = $re( 'a', 'y' );
			$r->lastIndex = 1;
			$a            = Js::replace( 'baa', $r, 'X' );
			$g            = $re( 'a', 'gy' );
			$g->lastIndex = 4;
			return array( $a, $r->lastIndex, Js::replaceAll( 'aaba', $g, 'X' ), $g->lastIndex );
		},
	),
	array(
		'["😀x".includes("x", 1), "😀x".includes("😀", 1), "😀x".startsWith("x", 1), "a😀".endsWith("a", 2), "a😀".endsWith("", 2), "abc".startsWith("b", 1.8), "abc".endsWith("bc", Infinity), "abc".includes("a", 1)]',
		static function () {
			$call = static fn ( $source, $method, $value, $at ) => Js::dynamicCallMethod( $source, $method, new JsArray( array( $value, $at ) ) );
			return array( $call( '😀x', 'includes', 'x', 1 ), $call( '😀x', 'includes', '😀', 1 ), $call( '😀x', 'startsWith', 'x', 1 ), $call( 'a😀', 'endsWith', 'a', 2 ), $call( 'a😀', 'endsWith', '', 2 ), $call( 'abc', 'startsWith', 'b', 1.8 ), $call( 'abc', 'endsWith', 'bc', INF ), $call( 'abc', 'includes', 'a', 1 ) );
		},
	),
	array( '"".repeat(Infinity)', fn () => Js::repeat( '', INF ) ),
	array(
		'[undefined, null, false, 0, -0, NaN, "", "0", 3].map(v => v ?? "fallback")',
		fn () => array_map( static fn ( $v ) => Js::coalesce( $v, 'fallback' ), array( Js::undefined(), null, false, 0, -0.0, NAN, '', '0', 3 ) ),
	),
	array(
		'[undefined, null, {x: null}, {}, {x: false}, {x: "0"}].map(v => [typeof v?.x, v?.x ?? 7])',
		fn () => array_map( static fn ( $v ) => array( Js::typeOf( Js::optionalDataGet( $v, 'x' ) ), Js::coalesce( Js::optionalDataGet( $v, 'x' ), 7 ) ), array( Js::undefined(), null, new JsObject( array( 'x' => null ) ), new JsObject(), new JsObject( array( 'x' => false ) ), new JsObject( array( 'x' => '0' ) ) ) ),
	),
	array(
		'[(255).toString(16), (-255).toString(2), (0).toString(36), (35).toString(36), (9007199254740991).toString(36), (10).toString(10)]',
		fn () => array_map( static fn ( $pair ) => Js::dynamicCallMethod( $pair[0], 'toString', new JsArray( array( $pair[1] ) ) ), array( array( 255, 16 ), array( -255, 2 ), array( 0, 36 ), array( 35, 36 ), array( 9007199254740991, 36 ), array( 10, 10 ) ) ),
	),
	array(
		'(() => { try { (1).toString(1); return "no"; } catch (e) { return e.name; } })()',
		function () {
			try {
				Js::dynamicCallMethod( 1, 'toString', new JsArray( array( 1 ) ) );
				return 'no';
			} catch ( JsError $e ) {
				return $e->jsName; } },
	),
	// for-in over a subclass visits inherited static fields after its own; Object.keys doesn't.
	array(
		'(() => { class A { static x = 1; static z = 0; } class B extends A { static y = 2; static x = 3; } const k = []; for (const n in B) k.push(n); return [k, Object.keys(B)]; })()',
		function () {
			$a = new \SpacePress\JsClass(
				null,
				null,
				static function () {},
				array(),
				array(),
				new JsObject(
					array(
						'x' => 1,
						'z' => 0,
					)
				)
			);
			$b = new \SpacePress\JsClass(
				$a,
				null,
				static function () {},
				array(),
				array(),
				new JsObject(
					array(
						'y' => 2,
						'x' => 3,
					)
				)
			);
			return array( new JsArray( iterator_to_array( Js::dynamicForIn( $b ), false ) ), Js::dynamicKeys( $b ) ); },
	),
	// Object rest over a class collects its static fields; methods are non-enumerable.
	array(
		'(() => { class C { static theme = "dark"; static size = 3; static describe() { return 1; } } const { ...rest } = C; return [Object.keys(C), rest]; })()',
		function () {
			$c = new \SpacePress\JsClass(
				null,
				null,
				static function () {},
				array(),
				array( 'describe' => static fn () => 1 ),
				new JsObject(
					array(
						'theme' => 'dark',
						'size'  => 3,
					)
				)
			);
			return array( Js::dynamicKeys( $c ), Js::dynamicRest( $c, array() ) ); },
	),
	array(
		'(() => { const groups = /(?<x>a)/.exec("a").groups; groups.__proto__ = "own"; return [typeof groups.toString, typeof structuredClone(groups).toString, JSON.stringify(groups)]; })()',
		function () {
			$groups = Js::dynamicGet( Js::dynamicRegExpExec( new \SpacePress\RegExp( '(?<x>a)' ), 'a' ), 'groups' );
			Js::dynamicSet( $groups, '__proto__', 'own' );
			$snapshot = Js::detach( $groups );
			return array( Js::typeOf( Js::dynamicGet( $snapshot, 'toString' ) ), Js::typeOf( Js::dynamicGet( Js::clone( $groups ), 'toString' ) ), Js::jsonStringify( $snapshot ) ); },
	),
	// Imported JS values use checked dynamic operations, with undefined distinct from null.
	array(
		'(() => { const v = {present: null}; return [v.present === null, typeof v.missing, Boolean(v.missing), String(v.missing), Number.isNaN(Number(v.missing)), JSON.stringify({a: undefined, b: null, c: [undefined]})]; })()',
		function () {
			$v = new JsObject( array( 'present' => null ) );
			$missing = Js::dynamicGet( $v, 'missing' );
			return array(
				Js::dynamicGet( $v, 'present' ) === null,
				Js::typeOf( $missing ),
				Js::truthy( $missing ),
				Js::str( $missing ),
				is_nan( Js::toNumber( $missing ) ),
				Js::jsonStringify(
					new JsObject(
						array(
							'a' => $missing,
							'b' => null,
							'c' => new JsArray( array( $missing ) ),
						)
					)
				),
			); },
	),
	array(
		'(() => { const a = [1, 2]; a.extra = null; a[1] = 4; const o = {10: 1, 2: 1, z: 1, a: 1}; return [Object.keys(a), a.length, a[1], a.extra, Object.keys(o), Object.keys("🙂"), Object.keys(3)]; })()',
		function () {
			$a = new JsArray( array( 1, 2 ) );
			Js::dynamicSet( $a, 'extra', null );
			Js::dynamicSet( $a, '1', 4 );
			return array(
				Js::dynamicKeys( $a ),
				Js::dynamicGet( $a, 'length' ),
				Js::dynamicGet( $a, '1' ),
				Js::dynamicGet( $a, 'extra' ),
				Js::dynamicKeys(
					new JsObject(
						array(
							'10' => 1,
							'2'  => 1,
							'z'  => 1,
							'a'  => 1,
						)
					)
				),
				Js::dynamicKeys( '🙂' ),
				Js::dynamicKeys( 3 ),
			); },
	),
	array(
		'(function () { "use strict"; const a = arguments; a.length = 1; a[5] = null; return [Array.isArray(a), a.length, Object.keys(a), JSON.stringify(a), a.caller === undefined, Object.hasOwn(a,"length"), Object.hasOwn(a,"callee")]; })(3, 4)',
		function () {
			$a = Js::arguments( array( 3, 4 ) );
			Js::dynamicSet( $a, 'length', 1 );
			Js::dynamicSet( $a, '5', null );
			return array( $a instanceof JsArray, Js::dynamicGet( $a, 'length' ), Js::dynamicKeys( $a ), Js::jsonStringify( $a ), Js::dynamicGet( $a, 'caller' ) === Js::undefined(), Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( $a, 'length' ) ) ), Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( $a, 'callee' ) ) ) ); },
	),
	// An arguments object is an object, so it can be an entry record for Object.fromEntries and Map.
	array(
		'(function () { return [Object.fromEntries([arguments]), [...new Map([arguments])]]; })("k", "v")',
		function () {
			$a = Js::arguments( array( 'k', 'v' ) );
			return array( Js::dynamicStaticCall( 'Object', 'fromEntries', new JsArray( array( new JsArray( array( $a ) ) ) ) ), Js::dynamicIterable( Js::dynamicConstruct( 'Map', new JsArray( array( new JsArray( array( $a ) ) ) ) ) ) ); },
	),
	array(
		'[[] == 0, false == "0", null == undefined, NaN == NaN, "" == 0, [1] == true, {} == "[object Object]", {} == {}]',
		fn () => array( Js::looseEq( new JsArray(), 0 ), Js::looseEq( false, '0' ), Js::looseEq( null, Js::undefined() ), Js::looseEq( NAN, NAN ), Js::looseEq( '', 0 ), Js::looseEq( new JsArray( array( 1 ) ), true ), Js::looseEq( new JsObject(), '[object Object]' ), Js::looseEq( new JsObject(), new JsObject() ) ),
	),
	array(
		'["ab".slice(0, null), "ab".slice(0, undefined), "ab".charCodeAt(5), "éCOLE".toLowerCase(), "Straße".toUpperCase()]',
		fn () => array( Js::dynamicCallMethod( 'ab', 'slice', new JsArray( array( 0, null ) ) ), Js::dynamicCallMethod( 'ab', 'slice', new JsArray( array( 0, Js::undefined() ) ) ), Js::dynamicCallMethod( 'ab', 'charCodeAt', new JsArray( array( 5 ) ) ), Js::dynamicCallMethod( 'éCOLE', 'toLowerCase', new JsArray() ), Js::dynamicCallMethod( 'Straße', 'toUpperCase', new JsArray() ) ),
	),
	array(
		'(() => { const r = /(a)?b/g; const m = r.exec("🙂b ab"); const n = r.exec("🙂b ab"); const end = r.exec("🙂b ab"); return [m.index, m[1] === undefined, n.index, n[1], end, r.lastIndex]; })()',
		function () {
			$r = new \SpacePress\RegExp( '(a)?b', 'g' );
			$m = Js::dynamicRegExpExec( $r, '🙂b ab' );
			$n = Js::dynamicRegExpExec( $r, '🙂b ab' );
			$end = Js::dynamicRegExpExec( $r, '🙂b ab' );
			return array( Js::dynamicGet( $m, 'index' ), Js::dynamicGet( $m, '1' ) === Js::undefined(), Js::dynamicGet( $n, 'index' ), Js::dynamicGet( $n, '1' ), $end, $r->lastIndex ); },
	),
	array(
		'(() => { const s = new Set([1, 1, NaN, NaN]); const m = new Map([["a", 1], ["a", 2], [null, 3]]); return [[...s], [...m], s.size, m.get(null), m.has("x"), Object.prototype.toString.call(s), Object.prototype.toString.call(m), new Date(0).toISOString()]; })()',
		function () {
			$s = Js::dynamicConstruct( 'Set', new JsArray( array( new JsArray( array( 1, 1, NAN, NAN ) ) ) ) );
			$m = Js::dynamicConstruct( 'Map', new JsArray( array( new JsArray( array( new JsArray( array( 'a', 1 ) ), new JsArray( array( 'a', 2 ) ), new JsArray( array( null, 3 ) ) ) ) ) ) );
			return array( Js::dynamicIterable( $s ), Js::dynamicIterable( $m ), Js::dynamicGet( $s, 'size' ), Js::dynamicCallMethod( $m, 'get', new JsArray( array( null ) ) ), Js::dynamicCallMethod( $m, 'has', new JsArray( array( 'x' ) ) ), Js::dynamicObjectTag( $s ), Js::dynamicObjectTag( $m ), Js::dynamicCallMethod( Js::dynamicConstruct( 'Date', new JsArray( array( 0 ) ) ), 'toISOString', new JsArray() ) ); },
	),
	array(
		'(() => { const a = BigInt("9007199254740993"); const b = BigInt("9007199254740993"); const map = new Map([[a, 1]]); const set = new Set([a, b]); return [map.get(b), set.size, map.delete(b), map.size]; })()',
		static function () {
			$a   = \SpacePress\JsBigInt::of( '9007199254740993' );
			$b   = \SpacePress\JsBigInt::of( '9007199254740993' );
			$map = ( new \SpacePress\JsMap() )->set( $a, 1 );
			$set = ( new \SpacePress\JsSet() )->add( $a )->add( $b );
			return array( $map->get( $b ), $set->size(), $map->delete( $b ), $map->size() );
		},
	),
	array(
		'(() => { const source = 9007199254740993; const rounded = 9007199254740992; const map = new Map([[source, "value"]]); const set = new Set([source, rounded]); return [map.get(rounded), map.has(rounded), set.size]; })()',
		static function () {
			$source = 9007199254740993;
			$rounded = 9007199254740992;
			$map = ( new \SpacePress\JsMap() )->set( $source, 'value' );
			$set = ( new \SpacePress\JsSet() )->add( $source )->add( $rounded );
			return array( $map->get( $rounded ), $map->has( $rounded ), $set->size() );
		},
	),
	// Live Map/Set iteration, delete/clear/forEach and iterator objects (docs/decisions/2026-11-07-stdlib-objects.md).
	array(
		'(() => { const m = new Map([["b", 1], ["a", 2]]); const seen = []; for (const [k, v] of m) { seen.push(k + v); if (k === "b") { m.set("c", 3); m.delete("a"); } } const it = m.keys(); const first = it.next(); const s = new Set([1, 2, 3]); const fe = []; s.forEach((v, k) => fe.push(v + k)); s.delete(2); const wasCleared = [s.size]; s.clear(); return [seen, first.value, first.done, [...it], m.size, fe, wasCleared, s.size, [...s.entries()], Object.prototype.toString.call(m.entries()), [...["x", "y"].entries()], [...["x"].keys()], Array.from(new Map([[1, 2]]).values())]; })()',
		function () {
			$call = static fn ( $r, $n, ...$a ) => Js::dynamicCallMethod( $r, $n, new JsArray( $a ) );
			$m    = Js::dynamicConstruct( 'Map', new JsArray( array( new JsArray( array( new JsArray( array( 'b', 1 ) ), new JsArray( array( 'a', 2 ) ) ) ) ) ) );
			$seen = array();
			foreach ( Js::dynamicIterator( $m ) as $entry ) {
				[$k, $v] = $entry->a;
				$seen[] = $k . $v;
				if ( 'b' === $k ) {
					$call( $m, 'set', 'c', 3 );
					$call( $m, 'delete', 'a' ); }
			}
			$it = $call( $m, 'keys' );
			$first = $call( $it, 'next' );
			$s  = Js::dynamicConstruct( 'Set', new JsArray( array( new JsArray( array( 1, 2, 3 ) ) ) ) );
			$fe = array();
			$call(
				$s,
				'forEach',
				static function ( $v, $k ) use ( &$fe ) {
					$fe[] = $v + $k;
				}
			);
			$call( $s, 'delete', 2 );
			$was_cleared = array( Js::dynamicGet( $s, 'size' ) );
			$call( $s, 'clear' );
			return array( new JsArray( $seen ), Js::dynamicGet( $first, 'value' ), Js::dynamicGet( $first, 'done' ), Js::dynamicIterable( $it ), Js::dynamicGet( $m, 'size' ), new JsArray( $fe ), new JsArray( $was_cleared ), Js::dynamicGet( $s, 'size' ), Js::dynamicIterable( $call( $s, 'entries' ) ), Js::dynamicObjectTag( $call( $m, 'entries' ) ), Js::dynamicIterable( $call( new JsArray( array( 'x', 'y' ) ), 'entries' ) ), Js::dynamicIterable( $call( new JsArray( array( 'x' ) ), 'keys' ) ), Js::dynamicStaticCall( 'Array', 'from', new JsArray( array( $call( Js::dynamicConstruct( 'Map', new JsArray( array( new JsArray( array( new JsArray( array( 1, 2 ) ) ) ) ) ) ), 'values' ) ) ) ) );
		},
	),
	array(
		'[Array.from({0:"a", 1:null, length:2}, (v,i) => String(v)+i), Math.round(-0.2), Math.min(), Number.isFinite("3"), JSON.stringify(undefined)]',
		fn () => array(
			Js::dynamicStaticCall(
				'Array',
				'from',
				new JsArray(
					array(
						new JsObject(
							array(
								'0'      => 'a',
								'1'      => null,
								'length' => 2,
							)
						),
						static fn ( $v, $i ) => Js::str( $v ) . $i,
					)
				)
			),
			Js::dynamicStaticCall( 'Math', 'round', new JsArray( array( -0.2 ) ) ),
			Js::dynamicStaticCall( 'Math', 'min', new JsArray() ),
			Js::dynamicStaticCall( 'Number', 'isFinite', new JsArray( array( '3' ) ) ),
			Js::dynamicStaticCall( 'JSON', 'stringify', new JsArray( array( Js::undefined() ) ) ) === Js::undefined() ? null : false,
		),
	),
	array(
		'[...["at","pop","shift","find","findLast","forEach"].map(n => [][n](() => false) === undefined), [null].find(() => true) === null, Object.fromEntries([["x"]]).x === undefined, Object.hasOwn([], "length")]',
		function () {
			$values = array_map( static fn ( $name ) => Js::dynamicCallMethod( new JsArray(), $name, new JsArray( array( static fn () => false ) ) ) === Js::undefined(), array( 'at', 'pop', 'shift', 'find', 'findLast', 'forEach' ) );
			return array( ...$values, Js::dynamicCallMethod( new JsArray( array( null ) ), 'find', new JsArray( array( static fn () => true ) ) ) === null, Js::dynamicGet( Js::dynamicStaticCall( 'Object', 'fromEntries', new JsArray( array( new JsArray( array( new JsArray( array( 'x' ) ) ) ) ) ) ), 'x' ) === Js::undefined(), Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( new JsArray(), 'length' ) ) ) ); },
	),
	array(
		'(() => { const f = new FormData(); f.append("name", "text"); const context = {}; const seen = []; f.forEach(function (value, name, owner) { seen.push([this === context, value, name, owner === f]); }, context); return seen; })()',
		function () {
			$form    = new \SpacePress\JsFormData();
			$context = new JsObject();
			$seen    = array();
			$form->append( 'name', 'text' );
			$visitor = Js::receiverFunction(
				static function ( $receiver, $value, $name, $owner ) use ( &$seen, $context, $form ): void {
					$seen[] = array( $receiver === $context, $value, $name, $owner === $form );
				}
			);
			Js::dynamicCallMethod( $form, 'forEach', new JsArray( array( $visitor, $context ) ) );
			return $seen;
		},
	),
	array(
		'[null, {}, 0, undefined].map(form => { try { return new FormData(form) instanceof FormData; } catch (e) { return e.name; } })',
		fn () => array_map(
			static function ( $form ) {
				try {
					return Js::dynamicConstruct( 'FormData', new JsArray( array( $form ) ) ) instanceof \SpacePress\JsFormData;
				} catch ( JsError $error ) {
					return $error->jsName;
				}
			},
			array( null, new JsObject(), 0, Js::undefined() )
		),
	),
	array(
		'(() => { const f = new FormData(); f.append(undefined, "kept"); const errors = ["get", "delete", "append", "set"].map(m => { try { f[m](); } catch (e) { return e.name; } }); return [errors, f.get(undefined)]; })()',
		function () {
			$form   = new \SpacePress\JsFormData();
			$errors = array();
			$form->append( Js::undefined(), 'kept' );
			foreach ( array( 'get', 'delete', 'append', 'set' ) as $method ) {
				try {
					Js::dynamicCallMethod( $form, $method, new JsArray() );
				} catch ( JsError $error ) {
					$errors[] = $error->jsName;
				}
			}
			return array( $errors, $form->get( Js::undefined() ) );
		},
	),
	array(
		'(() => { const f = new FormData(); const file = new File(["x"], "name", { lastModified: 0 }); f.append("a", file); f.append("b", file, "name"); f.append("c", file, "other"); f.set("d", file, "ignored", 0); return [f.get("a") === file, f.get("d") === file, f.get("b") === file, f.get("b").lastModified, f.get("c").lastModified, f.get("c").name]; })()',
		function () {
			$form = new \SpacePress\JsFormData();
			$file = new \SpacePress\JsBlob( 'x', '', 'name', 0, array( 1 ) );
			$form->append( 'a', $file );
			$form->append( 'b', $file, 'name' );
			$form->append( 'c', $file, 'other' );
			Js::dynamicCallMethod( $form, 'set', new JsArray( array( 'd', $file, 'ignored', 0 ) ) );
			return array( $form->get( 'a' ) === $file, $form->get( 'd' ) === $file, $form->get( 'b' ) === $file, $form->get( 'b' )->lastModified, $form->get( 'c' )->lastModified, $form->get( 'c' )->name );
		},
	),
	array(
		'(() => { const f = new FormData(); f.append("file", new Blob(["x"]), undefined); let error; try { f.append({toString(){throw new RangeError()}}, "x", undefined); } catch (e) { error = e.name; } return [f.get("file").name, error, f.has("text")]; })()',
		function () {
			$form = new \SpacePress\JsFormData();
			$blob = new \SpacePress\JsBlob( 'x', '', null, 0, array( 1 ) );
			Js::dynamicCallMethod( $form, 'append', new JsArray( array( 'file', $blob, Js::undefined() ) ) );
			try {
				Js::dynamicCallMethod( $form, 'append', new JsArray( array( new JsObject( array( 'toString' => static fn () => throw new JsError( 'coerced', 'RangeError' ) ) ), 'x', Js::undefined() ) ) );
			} catch ( JsError $error ) {
				return array( $form->get( 'file' )->name, $error->jsName, $form->has( 'text' ) );
			}
			return null;
		},
	),
	array(
		'(() => { const q = new URLSearchParams("q=1&q=2"); const f = new FormData(); f.append("x", "one"); f.append("x", "two"); return [Array.from(q), Array.from(f, ([k,v],i) => [k,v,i].join(":"))]; })()',
		static function () {
			$query = \SpacePress\JsUrlSearchParams::construct( 'q=1&q=2' );
			$form  = new \SpacePress\JsFormData();
			$form->append( 'x', 'one' );
			$form->append( 'x', 'two' );
			return array(
				Js::dynamicStaticCall( 'Array', 'from', new JsArray( array( $query ) ) ),
				Js::dynamicStaticCall(
					'Array',
					'from',
					new JsArray( array( $form, static fn ( $pair, $i ) => implode( ':', $pair->a ) . ':' . $i ) )
				),
			);
		},
	),
	array(
		'[(() => {const a=[1,2]; return Array.from(a,(v,i)=>{if(i===0)a[1]=9;return v})})(), (() => {const a={0:1,1:2,length:2}; return Array.from(a,(v,i)=>{if(i===0)a[1]=9;return v})})()]',
		function () {
			return array_map(
				static function ( $a ) {
					return Js::dynamicStaticCall(
						'Array',
						'from',
						new JsArray(
							array(
								$a,
								static function ( $value, $i ) use ( $a ) {
									if ( 0 === $i ) {
										Js::dynamicSet( $a, '1', 9 );
									} return $value;
								},
							)
						)
					);
				},
				array(
					new JsArray( array( 1, 2 ) ),
					new JsObject(
						array(
							'0'      => 1,
							'1'      => 2,
							'length' => 2,
						)
					),
				)
			); },
	),
	array(
		'(() => { const r=/(x)?b/; const m="ab".match(r); const g=/a/g; g.lastIndex=1; const all="aa".match(g); g.lastIndex=1; const text="aa".replace(g,"x"); return [m[1]===undefined,m.index,m.input,"ab".split(/(x)?/)[1]===undefined,"b".replace(/(a)?b/,(m,g)=>typeof g),all,text,g.lastIndex]; })()',
		function () {
			$m = Js::dynamicCallMethod( 'ab', 'match', new JsArray( array( new \SpacePress\RegExp( '(x)?b' ) ) ) );
			$g = new \SpacePress\RegExp( 'a', 'g' );
			$g->lastIndex = 1;
			$all = Js::dynamicCallMethod( 'aa', 'match', new JsArray( array( $g ) ) );
			$after_match = $g->lastIndex;
			$g->lastIndex = 1;
			$text = Js::dynamicCallMethod( 'aa', 'replace', new JsArray( array( $g, 'x' ) ) );
			return array( Js::dynamicGet( $m, '1' ) === Js::undefined(), Js::dynamicGet( $m, 'index' ), Js::dynamicGet( $m, 'input' ), Js::dynamicCallMethod( 'ab', 'split', new JsArray( array( new \SpacePress\RegExp( '(x)?' ) ) ) )->a[1] === Js::undefined(), Js::dynamicCallMethod( 'b', 'replace', new JsArray( array( new \SpacePress\RegExp( '(a)?b' ), static fn ( $m, $capture ) => Js::typeOf( $capture ) ) ) ), $all, $text, $g->lastIndex + $after_match ); },
	),
	array(
		'(() => {const a=[1,2]; const f=a.join; a.join=()=>"own"; const o={m:()=>1}; const n=o.m(o.m=()=>2); return [typeof f, f.call(a,"-"), a.join(), n, Math.min.apply(Math,[3,1]), Object.prototype.toString.call(Math), Object.keys(Math), JSON.stringify(Math)];})()',
		function () {
			$a = new JsArray( array( 1, 2 ) );
			$f = Js::dynamicGet( $a, 'join' );
			Js::dynamicSet( $a, 'join', static fn () => 'own' );
			$o = new JsObject( array( 'm' => static fn () => 1 ) );
			$method = Js::dynamicMethod( $o, 'm' );
			$n = $method( Js::dynamicSet( $o, 'm', static fn () => 2 ) );
			$math = Js::dynamicNamespace( 'Math' );
			return array( Js::typeOf( $f ), Js::dynamicCallMethod( $f, 'call', new JsArray( array( $a, '-' ) ) ), Js::dynamicCallMethod( $a, 'join', new JsArray() ), $n, Js::dynamicCallMethod( Js::dynamicGet( $math, 'min' ), 'apply', new JsArray( array( $math, new JsArray( array( 3, 1 ) ) ) ) ), Js::dynamicObjectTag( $math ), Js::dynamicKeys( $math ), Js::jsonStringify( $math ) ); },
	),
	array(
		'[Math.round(0.49999999999999994), Math.round(4503599627370497), "abc".endsWith("ab",-1), "abc".split(undefined,0)]',
		fn () => array( Js::dynamicStaticCall( 'Math', 'round', new JsArray( array( 0.49999999999999994 ) ) ), Js::dynamicStaticCall( 'Math', 'round', new JsArray( array( 4503599627370497 ) ) ), Js::dynamicCallMethod( 'abc', 'endsWith', new JsArray( array( 'ab', -1 ) ) ), Js::dynamicCallMethod( 'abc', 'split', new JsArray( array( Js::undefined(), 0 ) ) ) ),
	),
	array( '"foo".includes(/foo/)', fn () => Js::dynamicCallMethod( 'foo', 'includes', new JsArray( array( new \SpacePress\RegExp( 'foo' ) ) ) ) ),
	array(
		'(() => { const e = Error("bad input"); return [e.name,e.message,String(e),JSON.stringify(e),Object.keys(e),Object.prototype.toString.call(e),Error(undefined).message,Error(null).message]; })()',
		function () {
			$e = Js::dynamicConstruct( 'Error', new JsArray( array( 'bad input' ) ) );
			return array( Js::dynamicGet( $e, 'name' ), Js::dynamicGet( $e, 'message' ), Js::str( $e ), Js::jsonStringify( $e ), Js::dynamicKeys( $e ), Js::dynamicObjectTag( $e ), Js::dynamicConstruct( 'Error', new JsArray( array( Js::undefined() ) ) )->getMessage(), Js::dynamicConstruct( 'Error', new JsArray( array( null ) ) )->getMessage() ); },
	),
	array(
		'(() => {const o={valueOf:()=>7};return [Number(o),o+2]})()',
		function () {
			$o = new JsObject( array( 'valueOf' => static fn () => 7 ) );
			return array( Js::toNumber( $o ), Js::dynamicBinary( '+', $o, 2 ) ); },
	),
	array( 'null.x', fn () => Js::dynamicGet( null, 'x' ) ),
	array( '"x".missing()', fn () => Js::dynamicCallMethod( 'x', 'missing', new JsArray() ) ),
	// ---- numStr / str
	array( 'String(0.1 + 0.2)', fn () => Js::numStr( 0.1 + 0.2 ) ),
	array( 'String(1e21)', fn () => Js::numStr( 1e21 ) ),
	array( 'String(1e21 - 65536)', fn () => Js::numStr( 1e21 - 65536 ) ),
	array( 'String(1e-7)', fn () => Js::numStr( 1e-7 ) ),
	array( 'String(0.000001)', fn () => Js::numStr( 0.000001 ) ),
	array( 'String(-1.5e-7)', fn () => Js::numStr( -1.5e-7 ) ),
	array( 'String(-0)', fn () => Js::numStr( -0.0 ) ),
	array( 'String(123456789012345680000)', fn () => Js::numStr( 123456789012345680000 ) ),
	array( 'String(5e-324)', fn () => Js::numStr( 5e-324 ) ),
	array( 'String(1.7976931348623157e308)', fn () => Js::numStr( 1.7976931348623157e308 ) ),
	array( 'String(2 ** 53 + 2)', fn () => Js::numStr( 2 ** 53 + 2 ) ),
	// n(): an integer result past ±2^53 rounds to a double; postStep() steps through it.
	array( '[2 ** 53 + 1, -(2 ** 53) - 1, 2 ** 53 * 3 + 1, 2 ** 53 - 1, 1 + 2]', fn () => array( Js::n( 2 ** 53 + 1 ), Js::n( -( 2 ** 53 ) - 1 ), Js::n( 2 ** 53 * 3 + 1 ), Js::n( 2 ** 53 - 1 ), Js::n( 1 + 2 ) ) ),
	// add/sub/mul/neg/pow: an exact int operand past ±2^53 (stored, or from input) is the double JS holds.
	array(
		'(() => { const n = 9007199254740993, m = -9007199254740995; let k = n; const old = k++; return [old - 1, n + 1, n - 1, n * 1, -n, m + 2, n - m, n ** 1, k]; })()',
		function () {
			$n = 9007199254740993;
			$m = -9007199254740995;
			$k = $n;
			$old = Js::postStep( $k, 1 );
			return array( $old - 1, Js::add( $n, 1 ), Js::sub( $n, 1 ), Js::mul( $n, 1 ), Js::neg( $n ), Js::add( $m, 2 ), Js::sub( $n, $m ), Js::pow( $n, 1 ), $k ); },
	),
	array(
		'(() => { let i = 2 ** 53; const old = i++; const pre = ++i; return [old, pre, i, i + 1 === i]; })()',
		function () {
				$i = 2 ** 53;
				$old = Js::postStep( $i, 1 );
				$pre = Js::preStep( $i, 1 );
				return array( $old, $pre, $i, Js::n( $i + 1 ) === $i ); },
	),
	array( 'String(100 / 3)', fn () => Js::numStr( 100 / 3 ) ),
	array( 'String(NaN) + String(-Infinity)', fn () => Js::numStr( NAN ) . Js::numStr( -INF ) ),
	array( 'String([1, [2, null], "a", true])', fn () => Js::str( jsValue( array( 1, array( 2, null ), 'a', true ) ) ) ),
	array( 'String({a: 1}) + String(null)', fn () => Js::str( jsValue( array( 'a' => 1 ) ) ) . Js::str( null ) ),
	array( 'String(/a\/b/gi)', fn () => Js::str( $re( 'a\/b', 'ig' ) ) ),

	// ---- toNumber / parseInt / parseFloat
	array(
		'[parseInt("f", 9007199254741007), parseInt("10", 9007199254740993), parseInt("10", 9007199254740995)]',
		fn () => array( Js::parseInt( 'f', 9007199254741007 ), Js::parseInt( '10', 9007199254740993 ), Js::parseInt( '10', 9007199254740995 ) ),
	),
	array(
		'[String(Math.max(9007199254740993, 0)), String(Math.min(-9007199254740993, 0)), String(Math.max(9223372036854775807))]',
		fn () => array( Js::numStr( Js::max( 9007199254740993, 0 ) ), Js::numStr( Js::min( -9007199254740993, 0 ) ), Js::numStr( Js::max( PHP_INT_MAX ) ) ),
	),
	array(
		'[Math.hypot(), Math.hypot(-3, 4), Math.hypot(NaN, -Infinity), Math.hypot(1, NaN), Math.hypot(-0)]',
		fn () => array( Js::hypot(), Js::hypot( -3, 4 ), Js::hypot( NAN, -INF ), Js::hypot( 1, NAN ), Js::hypot( -0.0 ) ),
	),
	array(
		'[String(Math.hypot(1, ...Array(100).fill(1e-8))), String(Math.hypot(...Array(100).fill(1e-8), 1))]',
		fn () => array( Js::numStr( Js::hypot( 1, ...array_fill( 0, 100, 1e-8 ) ) ), Js::numStr( Js::hypot( ...array_merge( array_fill( 0, 100, 1e-8 ), array( 1 ) ) ) ) ),
	),
	array(
		'["", "  12  ", " \n 4.5e1  ", ".5", "5.", "-0", "+.5e-2"].map(Number)',
		fn () => array_map( Js::toNumber( ... ), array( '', '  12  ', "\u{a0}\n 4.5e1 \u{2028}", '.5', '5.', '-0', '+.5e-2' ) ),
	),
	array(
		'["0x1F", "0b101", "0o17", "0X1f", "-0x10", "0x", "1_000", "12px", "Infinity", "-Infinity", "infinity", "1e400"].map(Number)',
		fn () => array_map( Js::toNumber( ... ), array( '0x1F', '0b101', '0o17', '0X1f', '-0x10', '0x', '1_000', '12px', 'Infinity', '-Infinity', 'infinity', '1e400' ) ),
	),
	array( '[null, true, false, [], [7], [1, 2]].map(Number)', fn () => array_map( fn ( $v ) => Js::toNumber( jsValue( $v ) ), array( null, true, false, array(), array( 7 ), array( 1, 2 ) ) ) ),
	array(
		'["08", "0x1F", "  -42px", "1e3", "", "-0", "9007199254740993", "123456789012345678901234567890", "+-1"].map(s => parseInt(s))',
		fn () => array_map( fn ( $s ) => Js::parseInt( $s ), array( '08', '0x1F', '  -42px', '1e3', '', '-0', '9007199254740993', '123456789012345678901234567890', '+-1' ) ),
	),
	array(
		'["9007199254740993", "-9007199254740993", "9007199254740992", "0x20000000000001", "0o400000000000000001", "0b100000000000000000000000000000000000000000000000000001"].map(Number).map((n) => n - 1)',
		fn () => array_map( fn ( $s ) => Js::n( Js::toNumber( $s ) - 1 ), array( '9007199254740993', '-9007199254740993', '9007199254740992', '0x20000000000001', '0o400000000000000001', '0b100000000000000000000000000000000000000000000000000001' ) ),
	),
	array(
		'(() => { const v = JSON.parse(\'{"n":9007199254740993,"l":[-9007199254740995,3]}\'); return [v.n - 1, v.l[0] + 1, v.l[1] + 1]; })()',
		function () {
			$v = Js::jsonParse( '{"n":9007199254740993,"l":[-9007199254740995,3]}' );
			return array( Js::n( $v->p['n'] - 1 ), Js::n( $v->p['l']->a[0] + 1 ), Js::n( $v->p['l']->a[1] + 1 ) ); },
	),
	array(
		'[2 ** 60, 2 ** 53 + 1, (-2) ** 3, 2 ** -2, 2 ** 0.5, 1 ** Infinity, (-1) ** -Infinity, 2 ** Infinity, 1 ** NaN]',
		fn () => array( Js::pow( 2, 60 ), Js::n( Js::pow( 2, 53 ) + 1 ), Js::pow( -2, 3 ), Js::pow( 2, -2 ), Js::pow( 2, 0.5 ), Js::pow( 1, INF ), Js::pow( -1, -INF ), Js::pow( 2, INF ), Js::pow( 1, NAN ) ),
	),
	array(
		'[parseInt("ff", 16), parseInt("0xff", 16), parseInt("0xff", 10), parseInt("102", 2), parseInt("z", 36), parseInt("1", 37), parseInt("10", 0), parseInt("10", 4.9), parseInt("10", -1)]',
		fn () => array( Js::parseInt( 'ff', 16 ), Js::parseInt( '0xff', 16 ), Js::parseInt( '0xff', 10 ), Js::parseInt( '102', 2 ), Js::parseInt( 'z', 36 ), Js::parseInt( '1', 37 ), Js::parseInt( '10', 0 ), Js::parseInt( '10', 4.9 ), Js::parseInt( '10', -1 ) ),
	),
	array(
		'["3.14abc", ".5", "-.5e-3x", "Infinityx", "-Infinity", "e5", "  1e400", "-0", "1.e2", "0x10"].map(parseFloat)',
		fn () => array_map( Js::parseFloat( ... ), array( '3.14abc', '.5', '-.5e-3x', 'Infinityx', '-Infinity', 'e5', '  1e400', '-0', '1.e2', '0x10' ) ),
	),

	// ---- truthy / typeof / equality / Number.*
	array( '[null, 0, -0, NaN, "", "0", [], {}, 0.1].map(Boolean)', fn () => array_map( Js::truthy( ... ), array( null, 0, -0.0, NAN, '', '0', array(), array( 'a' => 1 ), 0.1 ) ) ),
	array(
		'[typeof null, typeof [], typeof 1.5, typeof "", typeof true, typeof (() => 1)]',
		fn () => array( Js::typeOf( null ), Js::typeOf( array() ), Js::typeOf( 1.5 ), Js::typeOf( '' ), Js::typeOf( true ), Js::typeOf( fn () => 1 ) ),
	),
	array( '[1 === 1.0, NaN === NaN, 0 === -0, "1" === 1]', fn () => array( Js::strictEq( 1, 1.0 ), Js::strictEq( NAN, NAN ), Js::strictEq( 0, -0.0 ), Js::strictEq( '1', 1 ) ) ),
	array(
		'[Number.isInteger(5.0), Number.isInteger(5.5), Number.isInteger("5"), Number.isFinite(Infinity), Number.isFinite(1e308)]',
		fn () => array( Js::isInteger( 5.0 ), Js::isInteger( 5.5 ), Js::isInteger( '5' ), Js::isFinite( INF ), Js::isFinite( 1e308 ) ),
	),

	// ---- toFixed
	array(
		'[(9007199254740993).toFixed(2), (-9007199254740993).toFixed(2), (9223372036854775807).toFixed(2)]',
		fn () => array( Js::toFixed( 9007199254740993, 2 ), Js::toFixed( -9007199254740993, 2 ), Js::toFixed( PHP_INT_MAX, 2 ) ),
	),
	array(
		'[1.005.toFixed(2), 2.5.toFixed(0), (-1.5).toFixed(0), (-2.5).toFixed(0), 1.45.toFixed(1), 0.5.toFixed(0), 1.5.toFixed(0)]',
		fn () => array( Js::toFixed( 1.005, 2 ), Js::toFixed( 2.5 ), Js::toFixed( -1.5 ), Js::toFixed( -2.5 ), Js::toFixed( 1.45, 1 ), Js::toFixed( 0.5 ), Js::toFixed( 1.5 ) ),
	),
	array(
		'[(-0.0001).toFixed(2), (-0).toFixed(2), (42).toFixed(3), 1e21.toFixed(2), 123.456.toFixed(10), 5e-324.toFixed(3), 0.1.toFixed(20), 999.995.toFixed(2)]',
		fn () => array( Js::toFixed( -0.0001, 2 ), Js::toFixed( -0.0, 2 ), Js::toFixed( 42, 3 ), Js::toFixed( 1e21, 2 ), Js::toFixed( 123.456, 10 ), Js::toFixed( 5e-324, 3 ), Js::toFixed( 0.1, 20 ), Js::toFixed( 999.995, 2 ) ),
	),
	array( '(1).toFixed(101)', fn () => Js::toFixed( 1, 101 ) ),

	// ---- slice / substring / charAt / at / indexOf
	array(
		'["héllo".slice(1, -1), "héllo".slice(-3), "héllo".slice(2.9), "héllo".slice(-1.5), "héllo".slice(4, 2), "héllo".slice(NaN, 2)]',
		fn () => array( Js::slice( 'héllo', 1, -1 ), Js::slice( 'héllo', -3 ), Js::slice( 'héllo', 2.9 ), Js::slice( 'héllo', -1.5 ), Js::slice( 'héllo', 4, 2 ), Js::slice( 'héllo', NAN, 2 ) ),
	),
	array(
		'((s) => [s.slice(-2), s.slice(5), s.slice(0, s.length - 2), s.slice(s.indexOf("🙂")), s.substring(-3, 2), s.substring(7, 1.7), s.substring(4), s.substring(2, Infinity)])("héllo🙂")',
		fn () => array( Js::slice( 'héllo🙂', -2 ), Js::slice( 'héllo🙂', 5 ), Js::slice( 'héllo🙂', 0, Js::length( 'héllo🙂' ) - 2 ), Js::slice( 'héllo🙂', Js::indexOf( 'héllo🙂', '🙂' ) ), Js::substring( 'héllo🙂', -3, 2 ), Js::substring( 'héllo🙂', 7, 1.7 ), Js::substring( 'héllo🙂', 4 ), Js::substring( 'héllo🙂', 2, INF ) ),
	),
	array(
		'((s) => [s.charAt(0), s.charAt(-1), s.charAt(3), s.charAt(4), s.at(-1), s.at(-4), s.at(-5), s[3], s[-1], s[3.5], s[NaN], s[-0]])("a🙂b")',
		fn () => array( Js::charAt( 'a🙂b', 0 ), Js::charAt( 'a🙂b', -1 ), Js::charAt( 'a🙂b', 3 ), Js::charAt( 'a🙂b', 4 ), Js::strAt( 'a🙂b', -1 ), Js::strAt( 'a🙂b', -4 ), Js::strAt( 'a🙂b', -5 ), Js::strIndex( 'a🙂b', 3 ), Js::strIndex( 'a🙂b', -1 ), Js::strIndex( 'a🙂b', 3.5 ), Js::strIndex( 'a🙂b', NAN ), Js::strIndex( 'a🙂b', -0.0 ) ),
	),
	array(
		'((s) => [s.indexOf("aé"), s.indexOf("aé", 3), s.indexOf("🙂", 1), s.indexOf("", 99), s.indexOf("a", -5), s.lastIndexOf("aé"), s.lastIndexOf("aé", 5), s.lastIndexOf("🙂", -3), s.lastIndexOf("x"), s.lastIndexOf(""), s.lastIndexOf("", NaN), "愀a愀".lastIndexOf("a"), "愀愀".lastIndexOf("a")])("🙂aé🙂aé")',
		fn () => array( Js::indexOf( '🙂aé🙂aé', 'aé' ), Js::indexOf( '🙂aé🙂aé', 'aé', 3 ), Js::indexOf( '🙂aé🙂aé', '🙂', 1 ), Js::indexOf( '🙂aé🙂aé', '', 99 ), Js::indexOf( '🙂aé🙂aé', 'a', -5 ), Js::lastIndexOf( '🙂aé🙂aé', 'aé' ), Js::lastIndexOf( '🙂aé🙂aé', 'aé', 5 ), Js::lastIndexOf( '🙂aé🙂aé', '🙂', -3 ), Js::lastIndexOf( '🙂aé🙂aé', 'x' ), Js::lastIndexOf( '🙂aé🙂aé', '' ), Js::lastIndexOf( '🙂aé🙂aé', '', NAN ), Js::lastIndexOf( '愀a愀', 'a' ), Js::lastIndexOf( '愀愀', 'a' ) ),
	),
	// An explicit null position is ToNumber(null) = 0, not an omitted argument (compiled
	// String.prototype.lastIndexOf gets `undefined` as omitted, decided at build time).
	array(
		'["ab".lastIndexOf("b", null), "ab".lastIndexOf("b"), [1, 2].lastIndexOf(2, null), [1, 2].includes(1, null), "ab".at(null), [1, 2].at(null), "ab".indexOf("b", null)]',
		fn () => array( Js::lastIndexOf( 'ab', 'b', null ), Js::lastIndexOf( 'ab', 'b' ), Js::lastIndexOf( new JsArray( array( 1, 2 ) ), 2, null ), Js::includes( new JsArray( array( 1, 2 ) ), 1, null ), Js::strAt( 'ab', null ), Js::arrAt( new JsArray( array( 1, 2 ) ), null ), Js::indexOf( 'ab', 'b', null ) ),
	),
	// Whole characters round-trip through unit indexes.
	array(
		'["a🙂b".slice(1, 3), "a🙂".charAt(0), "🙂x".slice(2), "a".padEnd(3, "🙂"), "🙂".at(-3) ?? null]',
		fn () => array( Js::slice( 'a🙂b', 1, 3 ), Js::charAt( 'a🙂', 0 ), Js::slice( '🙂x', 2 ), Js::padEnd( 'a', 3, '🙂' ), Js::strAt( '🙂', -3 ) ),
	),

	// ---- split
	array(
		'["a,b,,c".split(",", 2), "abc".split(""), "".split(""), "".split(","), "a,b".split(",", 0), "ab".split("", -1), "a,b".split(",", 2.7)]',
		fn () => array( Js::split( 'a,b,,c', ',', 2 ), Js::split( 'abc', '' ), Js::split( '', '' ), Js::split( '', ',' ), Js::split( 'a,b', ',', 0 ), Js::split( 'ab', '', -1 ), Js::split( 'a,b', ',', 2.7 ) ),
	),
	array(
		'["a1b2c3".split(/\d/), "a1b2c3".split(/(\d)/, 4), "abc".split(/(?:)/), "".split(/x/), "".split(/(?:)/), "a, b ,c".split(/\s*,\s*/), "ab".split(/(x)?/)]',
		fn () => array( Js::split( 'a1b2c3', $re( '\d', '' ) ), Js::split( 'a1b2c3', $re( '(\d)', '' ), 4 ), Js::split( 'abc', $re( '(?:)', '' ) ), Js::split( '', $re( 'x', '' ) ), Js::split( '', $re( '(?:)', '' ) ), Js::split( 'a, b ,c', $re( '\s*,\s*', '' ) ), Js::split( 'ab', $re( '(x)?', '' ) ) ),
	),

	// ---- pad / trim / repeat
	array(
		'["5".padStart(3, "0"), "abc".padStart(10, "123"), "abc".padStart(2), "abc".padEnd(6.9, "xy"), "x".padStart(3, ""), "é".padEnd(3, "ü"), "🙂".padStart(4, "x"), "🙂".padStart(2, "x"), "a".padEnd(5, "🙂")]',
		fn () => array( Js::padStart( '5', 3, '0' ), Js::padStart( 'abc', 10, '123' ), Js::padStart( 'abc', 2 ), Js::padEnd( 'abc', 6.9, 'xy' ), Js::padStart( 'x', 3, '' ), Js::padEnd( 'é', 3, 'ü' ), Js::padStart( '🙂', 4, 'x' ), Js::padStart( '🙂', 2, 'x' ), Js::padEnd( 'a', 5, '🙂' ) ),
	),
	array(
		'[" ﻿ x  \t".trim(), " x ".trimStart(), " x ".trimEnd(), "​x".trim()]',
		fn () => array( Js::trim( "\u{a0}\u{feff} x \u{2028}\t" ), Js::trimStart( ' x ' ), Js::trimEnd( ' x ' ), Js::trim( "\u{200b}x" ) ),
	),
	array( '["ab".repeat(2.9), "x".repeat(0)]', fn () => array( Js::repeat( 'ab', 2.9 ), Js::repeat( 'x', 0 ) ) ),
	array( '"x".repeat(-1)', fn () => Js::repeat( 'x', -1 ) ),

	// ---- replace / replaceAll
	array(
		'["aaa".replace("a", "b"), "abc".replace("b", "[$&|$`|$\'|$$|$1]"), "abc".replace("x", "y"), "abc".replace("", "_")]',
		fn () => array( Js::replace( 'aaa', 'a', 'b' ), Js::replace( 'abc', 'b', '[$&|$`|$\'|$$|$1]' ), Js::replace( 'abc', 'x', 'y' ), Js::replace( 'abc', '', '_' ) ),
	),
	array(
		'((seen) => ["🙂a".replaceAll("", (m, i) => { seen.push(i); return ""; }), "🙂🙂".replace(/(?:)/g, (m, i) => { seen.push(i); return ""; }), "🙂a🙂".match(/x*/g), seen])([])',
		function () use ( $re ) {
			$seen = array();
			$f = function ( string $m, int $i ) use ( &$seen ) {
				$seen[] = $i;
				return '';
			};
			return array( Js::replaceAll( '🙂a', '', $f ), Js::replace( '🙂🙂', $re( '(?:)', 'g' ), $f ), Js::strMatch( '🙂a🙂', $re( 'x*', 'g' ) ), $seen ); },
	),
	array(
		'["🙂".replaceAll("", "$&"), "🙂".replace(/()/g, (m, g) => g ?? "x"), "🙂".match(/^/g), "🙂".match(/\\b/g), "🙂".match(/\\B/g), "a🙂a".match(/\\B/g), "🙂a".match(/(?=a)/gu)]',
		fn () => array( Js::replaceAll( '🙂', '', '$&' ), Js::replace( '🙂', $re( '()', 'g' ), fn ( $m, $g ) => $g ?? 'x' ), Js::strMatch( '🙂', $re( '^', 'g' ) ), Js::strMatch( '🙂', $re( '\b', 'g' ) ), Js::strMatch( '🙂', $re( '\B', 'g' ) ), Js::strMatch( 'a🙂a', $re( '\B', 'g' ) ), Js::strMatch( '🙂a', $re( '(?=a)', 'gu' ) ) ),
	),
	array(
		'"2020-01-02".replace(/(?<y>\d{4})-(?<m>\d\d)-(?<d>\d\d)/, "$<d>.$<m>.$<y> $<nope>|$2")',
		fn () => Js::replace( '2020-01-02', $re( '(?<y>\d{4})-(?<m>\d\d)-(?<d>\d\d)', '' ), '$<d>.$<m>.$<y> $<nope>|$2' ),
	),
	array(
		'["abc".replace(/(b)/g, "$1$1$2$<x>"), "abc".replace(/(b)/, "$10"), "abcabc".replace(/b/, "X"), "abcabc".replace(/B/gi, "X"), "aaa".replace(/a*?/g, "-")]',
		fn () => array( Js::replace( 'abc', $re( '(b)', 'g' ), '$1$1$2$<x>' ), Js::replace( 'abc', $re( '(b)', '' ), '$10' ), Js::replace( 'abcabc', $re( 'b', '' ), 'X' ), Js::replace( 'abcabc', $re( 'B', 'gi' ), 'X' ), Js::replace( 'aaa', $re( 'a*?', 'g' ), '-' ) ),
	),
	array(
		'["a1b22".replace(/\d+/g, (m, off) => `[${m}@${off}]`), "x=1,y=2".replace(/(\w)=(\d)/g, (m, k, v) => v + k), "🙂1é2".replace(/\d/g, (m, o, s) => o + s.length), "a🙂b".replace(/.?./gu, (m, at) => String(at)), "ab".replace(/(x)?b/, (m, g) => g ?? "unset")]',
		fn () => array( Js::replace( 'a1b22', $re( '\d+', 'g' ), fn ( $m, $off ) => "[$m@$off]" ), Js::replace( 'x=1,y=2', $re( '(\w)=(\d)', 'g' ), fn ( $m, $k, $v ) => $v . $k ), Js::replace( '🙂1é2', $re( '\d', 'g' ), fn ( $m, $o, $s ) => $o + Js::length( $s ) ), Js::replace( 'a🙂b', $re( '.?.', 'gu' ), fn ( $m, $at ) => (string) $at ), Js::replace( 'ab', $re( '(x)?b', '' ), fn ( $m, $g ) => Js::isNullish( $g ) ? 'unset' : $g ) ),
	),
	array(
		'["a.b.c".replaceAll(".", "-"), "aaa".replaceAll("", "-"), "aXbX".replaceAll(/x/gi, (m) => m.toLowerCase())]',
		fn () => array( Js::replaceAll( 'a.b.c', '.', '-' ), Js::replaceAll( 'aaa', '', '-' ), Js::replaceAll( 'aXbX', $re( 'x', 'gi' ), fn ( $m ) => strtolower( $m ) ) ),
	),
	array( '"a".replaceAll(/a/, "b")', fn () => Js::replaceAll( 'a', $re( 'a', '' ), 'b' ) ),

	array(
		'(() => { const g = /a/g, y = /a/y, empty = /a*/g; return [g.test("a"), g.lastIndex, g.test("a"), g.lastIndex, g.test("a"), y.test("ba"), y.lastIndex, y.test("a"), y.lastIndex, y.exec("a"), y.lastIndex, empty.test("b"), empty.lastIndex, empty.exec("b").index, empty.lastIndex]; })()',
		function () {
			$g = new \SpacePress\RegExp( 'a', 'g' );
			$y = new \SpacePress\RegExp( 'a', 'y' );
			$e = new \SpacePress\RegExp( 'a*', 'g' );
			return array( $g->test( 'a' ), $g->lastIndex, $g->test( 'a' ), $g->lastIndex, $g->test( 'a' ), $y->test( 'ba' ), $y->lastIndex, $y->test( 'a' ), $y->lastIndex, Js::dynamicRegExpExec( $y, 'a' ), $y->lastIndex, $e->test( 'b' ), $e->lastIndex, Js::dynamicGet( Js::dynamicRegExpExec( $e, 'b' ), 'index' ), $e->lastIndex ); },
	),
	array(
		'[/./uy, /a/gu, /a/y, /a/g, /\B/y].map(r => { r.lastIndex = 1; const match = r.exec("🙂a"); return [match && match[0], match && match.index, r.lastIndex]; })',
		static function () use ( $re ) {
			return array_map(
				static function ( $regex ) {
					$regex->lastIndex = 1;
					$match            = Js::dynamicRegExpExec( $regex, '🙂a' );
					return array( $match->a[0] ?? null, $match->p['index'] ?? null, $regex->lastIndex );
				},
				array( $re( '.', 'uy' ), $re( 'a', 'gu' ), $re( 'a', 'y' ), $re( 'a', 'g' ), $re( '\B', 'y' ) )
			);
		},
	),
	array(
		'(() => { const r = /\B/g; const m = r.exec("a🙂b"); return [m.index, r.lastIndex, "🙂\uFDD0".match(/\uFDD0/g)]; })()',
		static function () use ( $re ) {
			$r = $re( '\B', 'g' );
			$m = Js::dynamicRegExpExec( $r, 'a🙂b' );
			return array( $m->p['index'], $r->lastIndex, Js::strMatch( "🙂\u{FDD0}", $re( '\uFDD0', 'g' ) ) );
		},
	),
	array(
		'(() => { const r = /a*/y; r.lastIndex = 1; let offset; const out = "🙂a".replace(r, (_, i) => { offset = i; return ""; }); return [out, offset, r.lastIndex]; })()',
		static function () use ( $re ) {
			$r = $re( 'a*', 'y' );
			$r->lastIndex = 1;
			$out = Js::replace( '🙂a', $r, static function ( $match, $i ) use ( &$offset ) {
				$offset = $i;
				return '';
			} );
			return array( $out, $offset, $r->lastIndex );
		},
	),
	array(
		'["a".replace("a", "$<a$$>"), "a".replace(/(a)/, "$<x$1>"), "ababa".replaceAll("a", "$<$$>"), "a".replace(/(?<a>a)/, "$<a>")]',
		static fn () => array( Js::replace( 'a', 'a', '$<a$$>' ), Js::replace( 'a', $re( '(a)', '' ), '$<x$1>' ), Js::replaceAll( 'ababa', 'a', '$<$$>' ), Js::replace( 'a', $re( '(?<a>a)', '' ), '$<a>' ) ),
	),
	array(
		'(() => { const k = String.fromCharCode(92) + "k"; return [k + "<word>", k + "(?<x>a)", "[" + k + "](?<x>a)"].map(pattern => { try { return new RegExp(pattern).test("k<word>"); } catch (error) { return error.name; } }); })()',
		static function () use ( $re ) {
			return array_map(
				static function ( $pattern ) use ( $re ) {
					try {
						return $re( $pattern, '' )->test( 'k<word>' );
					} catch ( JsError $error ) {
						return $error->jsName; }
				},
				array( '\k<word>', '\k(?<x>a)', '[\k](?<x>a)' )
			);
		},
	),
	array(
		'[/\k<b>(?<b>x)/.test("x"), /(?<b>x)\k<b>/.test("xx"), /(?<=a)\k<b>/.test("ak<b>"), /[(?<]\k<b>/.test("(k<b>"), /\((a)\1/.test("(aa")]',
		static fn () => array( $re( '\k<b>(?<b>x)', '' )->test( 'x' ), $re( '(?<b>x)\k<b>', '' )->test( 'xx' ), $re( '(?<=a)\k<b>', '' )->test( 'ak<b>' ), $re( '[(?<]\k<b>', '' )->test( '(k<b>' ), $re( '\((a)\1', '' )->test( '(aa' ) ),
	),
	// ---- RegExp translation
	array(
		'[/HELLO/i.test("hello"), /a.b/s.test("a\nb"), /a.b/.test("a\nb"), /a.b/.test("a b"), /^.$/u.test("🙂"), /^\d$/.test("٣"), /^\w$/.test("é"), /^\s$/.test(" ")]',
		fn () => array( $re( 'HELLO', 'i' )->test( 'hello' ), $re( 'a.b', 's' )->test( "a\nb" ), $re( 'a.b', '' )->test( "a\nb" ), $re( 'a.b', '' )->test( "a\u{2028}b" ), $re( '^.$', 'u' )->test( '🙂' ), $re( '^\d$', '' )->test( '٣' ), $re( '^\w$', '' )->test( 'é' ), $re( '^\s$', '' )->test( "\u{a0}" ) ),
	),
	array(
		'["a\nb".replace(/^/gm, "> "), "a\n".replace(/$/, "!"), "a\nb\n".replace(/$/gm, ";"), "café x".replace(/\b/g, "|")]',
		fn () => array( Js::replace( "a\nb", $re( '^', 'gm' ), '> ' ), Js::replace( "a\n", $re( '$', '' ), '!' ), Js::replace( "a\nb\n", $re( '$', 'gm' ), ';' ), Js::replace( 'café x', $re( '\b', 'g' ), '|' ) ),
	),
	array(
		'["$12 €34 $5".match(/(?<=\$)\d+/g), "ax cx bx".match(/(?<=ab|c)x/g), "price: 42".match(/(?<!\d)\d(?<num>\d)/), "b".match(/(a)?b/), "xyz".match(/q/g)]',
		fn () => array( Js::strMatch( '$12 €34 $5', $re( '(?<=\$)\d+', 'g' ) ), Js::strMatch( 'ax cx bx', $re( '(?<=ab|c)x', 'g' ) ), Js::strMatch( 'price: 42', $re( '(?<!\d)\d(?<num>\d)', '' ) ), Js::strMatch( 'b', $re( '(a)?b', '' ) ), Js::strMatch( 'xyz', $re( 'q', 'g' ) ) ),
	),
	array(
		'[/(a)?b\1/.test("b"), /^(?<q>["\x27]).*\k<q>$/.test("\x27hi\x27"), /[^]/.test("\n"), /[]/.test("a"), /[\d\-x]/.test("-"), /^[\w\s]+$/.test("a b_1"), /^[^\W\d]+$/.test("ab"), /^[\D]$/.test("5")]',
		fn () => array( $re( '(a)?b\1', '' )->test( 'b' ), $re( '^(?<q>["\x27]).*\k<q>$', '' )->test( "'hi'" ), $re( '[^]', '' )->test( "\n" ), $re( '[]', '' )->test( 'a' ), $re( '[\d\-x]', '' )->test( '-' ), $re( '^[\w\s]+$', '' )->test( 'a b_1' ), $re( '^[^\W\d]+$', '' )->test( 'ab' ), $re( '^[\D]$', '' )->test( '5' ) ),
	),
	array(
		'[/é/.test("é"), /\u{1F642}/u.test("🙂"), /🙂/u.test("🙂"), /a\/b/.test("a/b"), /\x41\t/.test("A\t"), /[a-z]/i.test("K")]',
		fn () => array( $re( 'é', '' )->test( 'é' ), $re( '\u{1F642}', 'u' )->test( '🙂' ), $re( '🙂', 'u' )->test( '🙂' ), $re( 'a\/b', '' )->test( 'a/b' ), $re( '\x41\t', '' )->test( "A\t" ), $re( '[a-z]', 'i' )->test( 'K' ) ),
	),
	array( '[/x/gimsu.flags, /x/.source, new RegExp("").source, /a/g.global]', fn () => array( $re( 'x', 'usmig' )->flags, $re( 'x', '' )->source, $re( '', '' )->source, $re( 'a', 'g' )->global ) ),
	array( 'new RegExp("(", "")', fn () => $re( '(', '' ) ),

	array( '[new RegExp("\\u2028").source, new RegExp("\\u2029").source]', fn () => array( $re( "\u{2028}", '' )->source, $re( "\u{2029}", '' )->source ) ),

	// ---- sort / arrays
	array(
		'[10, 9, 1].sort()',
		function () {
				$a = jsValue( array( 10, 9, 1 ) );
				Js::sort( $a );
				return $a; },
	),
	array(
		'["b", "a", 10, 9, true, null, "B", "｡", "🙂"].sort()',
		function () {
					$a = jsValue( array( 'b', 'a', 10, 9, true, null, 'B', "\u{ff61}", '🙂' ) );
					Js::sort( $a );
					return $a; },
	),
	array(
		'[[3, 1, 2].sort((a, b) => b - a), [0.3, 0.1, 0.2].sort((a, b) => a - b), [{k: 1, i: 0}, {k: 0, i: 1}, {k: 1, i: 2}, {k: 0, i: 3}].sort((a, b) => a.k - b.k).map(o => o.i)]',
		fn () => array(
			Js::sorted( jsValue( array( 3, 1, 2 ) ), Js::sortComparator( fn ( $a, $b ) => $b - $a, array(), true ) ),
			Js::sorted( jsValue( array( 0.3, 0.1, 0.2 ) ), Js::sortComparator( fn ( $a, $b ) => $a - $b, array(), false ) ),
			Js::map(
				Js::sorted(
					jsValue(
						array(
							array(
								'k' => 1,
								'i' => 0,
							),
							array(
								'k' => 0,
								'i' => 1,
							),
							array(
								'k' => 1,
								'i' => 2,
							),
							array(
								'k' => 0,
								'i' => 3,
							),
						)
					),
					Js::sortComparator( fn ( $a, $b ) => $a->p['k'] - $b->p['k'], array( 'k' ), false )
				),
				fn ( $row ) => $row->p['i']
			),
		),
	),
	array(
		'(() => { const a = [1, 2, 3, 4, 5]; const r = a.splice(-2, 1, "x", "y"); return [a, r, a.slice(-2), a.slice(1, -10), a.at(-1), a.at(9)]; })()',
		function () {
			$a = jsValue( array( 1, 2, 3, 4, 5 ) );
			$r = Js::splice( $a, -2, 1, 'x', 'y' );
			return array( $a, $r, Js::arrSlice( $a, -2 ), Js::arrSlice( $a, 1, -10 ), Js::arrAt( $a, -1 ), Js::arrAt( $a, 9 ) ); },
	),
	array(
		'(() => { const a = [1, 2, 3]; a.splice(1); const b = [1, 2, 3, 4]; b.fill(0, -3, -1); const c = [1, 2]; c.reverse(); return [a, b, c]; })()',
		function () {
			$a = jsValue( array( 1, 2, 3 ) );
			Js::splice( $a, 1 );
			$b = jsValue( array( 1, 2, 3, 4 ) );
			Js::fill( $b, 0, -3, -1 );
			$c = jsValue( array( 1, 2 ) );
			Js::reverse( $c );
			return array( $a, $b, $c ); },
	),
	array(
		'((a) => [a.fill(9, 2, 2) === a, a.fill(9, 1, 0) === a, [...a]])`a${0}b`',
		static function () {
			$a = Js::templateStrings( 'parity-frozen-fill', array( 'a', 'b' ), array( 'a', 'b' ) );
			return array( Js::fill( $a, 9, 2, 2 ) === $a, Js::dynamicMethod( $a, 'fill' )( 9, 1, 0 ) === $a, $a->a );
		},
	),
	array(
		'((a) => { const trace = []; try { a.splice({valueOf() { trace.push("start"); return 1; }}, {valueOf() { trace.push("count"); return 0; }}); } catch (e) { return [trace, e.name, [...a]]; } })`a${0}b`',
		static function () {
			$a     = Js::templateStrings( 'parity-frozen-splice', array( 'a', 'b' ), array( 'a', 'b' ) );
			$trace = array();
			$start = new JsObject( array( 'valueOf' => static function () use ( &$trace ) {
				$trace[] = 'start';
				return 1;
			} ) );
			$count = new JsObject( array( 'valueOf' => static function () use ( &$trace ) {
				$trace[] = 'count';
				return 0;
			} ) );
			try {
				Js::dynamicMethod( $a, 'splice' )( $start, $count );
			} catch ( JsError $error ) {
				return array( $trace, $error->jsName, $a->a );
			}
			throw new LogicException( 'Expected a frozen array error.' );
		},
	),
	array(
		'[[NaN].includes(NaN), [NaN].indexOf(NaN), [1, 2, 1].lastIndexOf(1), [0].includes(-0), [1, "1"].indexOf("1"), [1, 2, 3].indexOf(1, -2)]',
		fn () => array( Js::includes( jsValue( array( NAN ) ), NAN ), Js::indexOf( jsValue( array( NAN ) ), NAN ), Js::lastIndexOf( jsValue( array( 1, 2, 1 ) ), 1 ), Js::includes( jsValue( array( 0 ) ), -0.0 ), Js::indexOf( jsValue( array( 1, '1' ) ), '1' ), Js::indexOf( jsValue( array( 1, 2, 3 ) ), 1, -2 ) ),
	),
	array(
		'[[1, [2, [3, [4]]]].flat(), [1, [2, [3, [4]]]].flat(Infinity), [1, 2].flatMap(x => [x, [x * 10]]), [null, 1, "a"].join("-"), [[1, 2], [3]].join(";")]',
		fn () => array( Js::flat( jsValue( array( 1, array( 2, array( 3, array( 4 ) ) ) ) ) ), Js::flat( jsValue( array( 1, array( 2, array( 3, array( 4 ) ) ) ) ), INF ), Js::flatMap( jsValue( array( 1, 2 ) ), fn ( $x ) => jsValue( array( $x, array( $x * 10 ) ) ) ), Js::join( jsValue( array( null, 1, 'a' ) ), '-' ), Js::join( jsValue( array( array( 1, 2 ), array( 3 ) ) ), ';' ) ),
	),
	array(
		'[[1, 2, 3].reduce((a, b) => a + b), [].reduce((a, b) => a + b, "init"), [5, 6].map((x, i) => x * i), [0, 1, "", "x"].filter(x => x), [1, 2, 3].findLast(x => x < 3), [1, 2].findIndex(x => x > 5), [].every(x => false), [1].some(x => x)]',
		fn () => array( Js::reduce( jsValue( array( 1, 2, 3 ) ), fn ( $a, $b ) => $a + $b ), Js::reduce( jsValue( array() ), fn ( $a, $b ) => $a + $b, 'init' ), Js::map( jsValue( array( 5, 6 ) ), fn ( $x, $i ) => $x * $i ), Js::filter( jsValue( array( 0, 1, '', 'x' ) ), fn ( $x ) => $x ), Js::findLast( jsValue( array( 1, 2, 3 ) ), fn ( $x ) => $x < 3 ), Js::findIndex( jsValue( array( 1, 2 ) ), fn ( $x ) => $x > 5 ), Js::every( jsValue( array() ), fn ( $x ) => false ), Js::some( jsValue( array( 1 ) ), fn ( $x ) => $x ) ),
	),
	array( '[].reduce((a, b) => a + b)', fn () => Js::reduce( jsValue( array() ), fn ( $a, $b ) => $a + $b ) ),
	array(
		'[Math.max(), Math.min(), Math.max(1, NaN, 3), Math.max(-0, 0), Math.min(0, -0), Math.max(2, 7.5, 3)]',
		fn () => array( Js::max(), Js::min(), Js::max( 1, NAN, 3 ), Js::max( -0.0, 0 ), Js::min( 0, -0.0 ), Js::max( 2, 7.5, 3 ) ),
	),
	array( 'Array.from({length: 3}, (_, i) => i * i)', fn () => Js::range( 3, fn ( $_, $i ) => $i * $i ) ),

	// ---- URL
	array(
		'(() => { const h = new Headers([["x", "y"], ["10", "ten"], ["2", "two"]]); const it = h[Symbol.iterator](); const first = it.next().value; h.delete("x"); h.set("z", "last"); return [first, ...it]; })()',
		static function () {
			$headers = new \SpacePress\FetchHeaders( array( 'x' => 'y', '10' => 'ten', '2' => 'two' ) );
			$entries = Js::dynamicIterator( $headers );
			$entries->current();
			$headers->delete( 'x' );
			$headers->set( 'z', 'last' );
			return iterator_to_array( $entries, false );
		},
	),
	array(
		'new URLSearchParams(new Headers([["x", "y"], ["a", "b"]])).toString()',
		static fn () => \SpacePress\JsUrlSearchParams::construct( new \SpacePress\FetchHeaders( array( 'x' => 'y', 'a' => 'b' ) ) )->toString(),
	),
	array(
		'[new Date(0), /a/, new URL("https://x.test/a"), new Error(), 7].map(value => new URLSearchParams(value).toString())',
		static fn () => array_map(
			static fn ( $value ) => \SpacePress\JsUrlSearchParams::construct( $value )->toString(),
			array( new \SpacePress\JsDate( 0 ), new \SpacePress\RegExp( 'a', '' ), \SpacePress\JsUrl::parse( 'https://x.test/a' ), new JsError( '' ), 7 )
		),
	),
	array(
		'(() => { const p = new URLSearchParams("k=v&a=b"), c = {}, seen = []; p.forEach(function (v,k) { if (k === "k") { p.append("m", "n"); seen.push([...p.keys()]); } seen.push([this === c, v, k]); }, c); return seen; })()',
		static function () {
			$params = \SpacePress\JsUrlSearchParams::construct( 'k=v&a=b' );
			$ctx    = new JsObject();
			$seen   = array();
			$visit  = Js::receiverFunction(
				static function ( $receiver, $value, $name ) use ( &$seen, $ctx, $params ) {
					if ( 'k' === $name ) {
						$params->append( 'm', 'n' );
						$seen[] = iterator_to_array( $params->keysIterator(), false );
					}
					$seen[] = array( $receiver === $ctx, $value, $name );
				}
			);
			Js::dynamicCallMethod( $params, 'forEach', new JsArray( array( $visit, $ctx ) ) );
			return $seen;
		},
	),
	array(
		'[new URL(null, "https://example.test/").href, new URL("https://example.test/").href]',
		static fn () => array(
			Js::dynamicConstruct( 'URL', new JsArray( array( null, 'https://example.test/' ) ) )->toString(),
			Js::dynamicConstruct( 'URL', new JsArray( array( 'https://example.test/' ) ) )->toString(),
		),
	),
	array( 'new URL("https://example.test/", null)', static fn () => Js::dynamicConstruct( 'URL', new JsArray( array( 'https://example.test/', null ) ) ) ),
	array(
		'URL.parse({ toString() { throw new RangeError("conversion"); } })',
		static fn () => \SpacePress\JsUrl::parse( new JsObject( array( 'toString' => static fn () => throw new JsError( 'conversion', 'RangeError' ) ) ) ),
	),
	array(
		'new URLSearchParams({10: "a", 2: "b", z: "c"}).toString()',
		static fn () => \SpacePress\JsUrlSearchParams::construct( new JsObject( array( 10 => 'a', 2 => 'b', 'z' => 'c' ) ) )->toString(),
	),
	array(
		'new URLSearchParams({ [Symbol.toStringTag]: 1 }).toString()',
		static function () {
			$record = new JsObject();
			$record->define_symbol( \SpacePress\JsSymbol::wellKnown( 'toStringTag' ), 1 );
			return \SpacePress\JsUrlSearchParams::construct( $record )->toString();
		},
	),
	array(
		'(() => { const f = new FormData(); f.append("x", "one"); f.append("x", "two"); const g = (function* () { yield ["q", "one"]; yield ["q", "two"]; })(); return [new URLSearchParams(f).toString(), new URLSearchParams(g).toString(), new URLSearchParams({ [Symbol.iterator]: () => [["a","b"]].values() }).toString(), new URLSearchParams(null).toString()]; })()',
		static function () {
			$form = new \SpacePress\JsFormData();
			$form->append( 'x', 'one' );
			$form->append( 'x', 'two' );
			$generator = new \SpacePress\JsGenerator(
				( static function () {
					yield new JsArray( array( 'q', 'one' ) );
					yield new JsArray( array( 'q', 'two' ) );
				} )()
			);
			$iterable = new JsObject();
			$iterable->define_symbol( \SpacePress\JsSymbol::wellKnown( 'iterator' ), static fn () => Js::dynamicMethod( new JsArray( array( new JsArray( array( 'a', 'b' ) ) ) ), 'values' )() );
			return array( \SpacePress\JsUrlSearchParams::construct( $form )->toString(), \SpacePress\JsUrlSearchParams::construct( $generator )->toString(), \SpacePress\JsUrlSearchParams::construct( $iterable )->toString(), \SpacePress\JsUrlSearchParams::construct( null )->toString() );
		},
	),
	array(
		'new URLSearchParams(["ab"]).toString()',
		static fn () => \SpacePress\JsUrlSearchParams::construct( new JsArray( array( 'ab' ) ) )->toString(),
	),
	// ---- objects
	array(
		'(() => { const key = Symbol("key"); const object = Object.fromEntries([[key, 1], ["key", 2], [key, 3], [null, null], ["missing"], new Uint8Array([5, 7])]); return [Object.keys(object), Reflect.ownKeys(object).at(-1) === key, object[key], object.key, object.null, object.missing, object[5]]; })()',
		static function () {
			$key    = \SpacePress\JsSymbol::create( new JsArray( array( 'key' ) ) );
			$object = Js::fromEntries( new JsArray( array( new JsArray( array( $key, 1 ) ), new JsArray( array( 'key', 2 ) ), new JsArray( array( $key, 3 ) ), new JsArray( array( null, null ) ), new JsArray( array( 'missing' ) ), \SpacePress\JsTypedArray::of( 'Uint8Array', array( 5, 7 ) ) ) ) );
			$keys   = Js::dynamicStaticCall( 'Reflect', 'ownKeys', new JsArray( array( $object ) ) )->a;
			return array( Js::dynamicKeys( $object ), end( $keys ) === $key, Js::dynamicGet( $object, $key ), $object->p['key'], $object->p['null'], $object->p['missing'], $object->p[5] );
		},
	),
	array(
		'(() => { class E extends Error {} const e = new E("m"); e.note = 1; const frozen = Object.freeze(e); let error; try { Object.defineProperty(e, "note", { value: 2 }); } catch (caught) { error = caught.name; } return [Object.freeze(e) === frozen, error, e.note]; })()',
		function () {
			$error            = \SpacePress\JsClass::builtin( 'Error' )->construct( 'm' );
			$error->p['note'] = 1;
			$frozen           = Js::dynamicStaticCall( 'Object', 'freeze', new JsArray( array( $error ) ) );
			try {
				Js::dynamicStaticCall( 'Object', 'defineProperty', new JsArray( array( $error, 'note', new JsObject( array( 'value' => 2 ) ) ) ) );
				$name = Js::undefined();
			} catch ( JsError $caught ) {
				$name = $caught->jsName;
			}
			return array( Js::dynamicStaticCall( 'Object', 'freeze', new JsArray( array( $error ) ) ) === $frozen, $name, $error->p['note'] );
		},
	),
	array(
		'(() => { const a = Object.freeze([1]); let error; try { a.push(2); } catch (e) { error = e.name; } return [Object.freeze(a) === a, error, a, Object.defineProperty(a, "0", { value: 1 }) === a, Object.defineProperty(a, "length", { value: 1 }) === a]; })()',
		function () {
			$array  = new JsArray( array( 1 ) );
			$frozen = Js::dynamicStaticCall( 'Object', 'freeze', new JsArray( array( $array ) ) );
			try {
				Js::dynamicMethod( $array, 'push' )( 2 );
				$error = Js::undefined();
			} catch ( JsError $caught ) {
				$error = $caught->jsName;
			}
			$same = static fn ( $key ) => Js::dynamicStaticCall( 'Object', 'defineProperty', new JsArray( array( $array, $key, new JsObject( array( 'value' => 1 ) ) ) ) ) === $array;
			return array( Js::dynamicStaticCall( 'Object', 'freeze', new JsArray( array( $array ) ) ) === $frozen, $error, $array, $same( '0' ), $same( 'length' ) );
		},
	),
	array(
		'[Object.keys(3n), Object.values(3n), Object.entries(3n), Object.hasOwn(3n, "toString")]',
		function () {
			$args = new JsArray( array( \SpacePress\JsBigInt::of( '3' ) ) );
			return array( Js::dynamicStaticCall( 'Object', 'keys', $args ), Js::dynamicStaticCall( 'Object', 'values', $args ), Js::dynamicStaticCall( 'Object', 'entries', $args ), Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( $args->a[0], 'toString' ) ) ) );
		},
	),
	array(
		'(() => { const array = [1, 2]; array.extra = 3; array["4294967295"] = 4; return [Reflect.ownKeys(array), Object.keys(array)]; })()',
		function () {
			$array = new JsArray( array( 1, 2 ) );
			Js::dynamicSet( $array, 'extra', 3 );
			Js::dynamicSet( $array, '4294967295', 4 );
			return array( Js::dynamicStaticCall( 'Reflect', 'ownKeys', new JsArray( array( $array ) ) ), Js::dynamicKeys( $array ) );
		},
	),
	array(
		'(() => { let node; try { Buffer.from(1); } catch (e) { node = e; } const abort = new Error("cancel"); abort.code = "ABORT_ERR"; abort.name = "AbortError"; return [node, new AggregateError([], "m"), new Error(), abort].map(e => [Reflect.ownKeys(e), Object.keys(e), Object.hasOwn(e, "name"), Object.hasOwn(e, "code"), "code" in e, Object.hasOwn(e, "errors"), "errors" in e]); })()',
		static function () {
			try {
				\SpacePress\Node\Buffer::from( 1 );
			} catch ( JsError $node ) {
				$aggregate = \SpacePress\JsPromise::staticCall( 'any', array( new JsArray() ) );
				$aggregate->then( null, null, false );
				return array_map(
					static fn ( $error ) => array(
						Js::dynamicStaticCall( 'Reflect', 'ownKeys', new JsArray( array( $error ) ) ),
						Js::dynamicKeys( $error ),
						Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( $error, 'name' ) ) ),
						Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( $error, 'code' ) ) ),
						Js::hasProperty( 'code', $error ),
						Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( $error, 'errors' ) ) ),
						Js::hasProperty( 'errors', $error ),
					),
					array( $node, $aggregate->result, new JsError( '', 'Error', false ), JsError::node( 'cancel', 'AbortError', 'ABORT_ERR' ) )
				);
			}
			return null;
		},
	),
	array(
		'(() => { class E extends Error {} const e = new E("m", { cause: 1 }); e.note = 1; e[2] = true; const before = Reflect.ownKeys(e); delete e.cause; return [before, Reflect.ownKeys(e), Object.keys(e), Reflect.ownKeys(new Error("m"))]; })()',
		function () {
			$error            = \SpacePress\JsClass::builtin( 'Error' )->construct( 'm', new JsObject( array( 'cause' => 1 ) ) );
			$error->p['note'] = 1;
			$error->p[2]      = true;
			$before = Js::dynamicStaticCall( 'Reflect', 'ownKeys', new JsArray( array( $error ) ) );
			Js::delete( $error, 'cause' );
			return array( $before, Js::dynamicStaticCall( 'Reflect', 'ownKeys', new JsArray( array( $error ) ) ), Js::dynamicKeys( $error ), Js::dynamicStaticCall( 'Reflect', 'ownKeys', new JsArray( array( new JsError( 'm' ) ) ) ) );
		},
	),
	array(
		'(() => { const o = {b: 1, 2: "two", a: [1], 1: "one"}; return [Object.keys(o), Object.values(o), Object.entries(o)]; })()',
		function () {
			$o = jsValue(
				array(
					'b' => 1,
					2   => 'two',
					'a' => array( 1 ),
					1   => 'one',
				)
			);
			return array( Js::keys( $o ), Js::values( $o ), Js::entries( $o ) ); },
	),
	array(
		'(() => { const {a, ...rest} = {a: 1, b: 2, c: 3}; return [rest, Object.fromEntries([["x", 1], ["y", [2]]]), Object.hasOwn({k: null}, "k"), Object.hasOwn([1], "length"), Object.hasOwn([1], "0"), Object.hasOwn([1], "1")]; })()',
		fn () => array(
			Js::omit(
				jsValue(
					array(
						'a' => 1,
						'b' => 2,
						'c' => 3,
					)
				),
				array( 'a' )
			),
			Js::fromEntries( jsValue( array( array( 'x', 1 ), array( 'y', array( 2 ) ) ) ) ),
			Js::hasOwn( jsValue( array( 'k' => null ) ), 'k' ),
			Js::hasOwn( new JsArray( array( 1 ) ), 'length' ),
			Js::hasOwn( new JsArray( array( 1 ) ), '0' ),
			Js::hasOwn( new JsArray( array( 1 ) ), '1' ),
		),
	),

	// ---- Headers
	array(
		'["café", "ÿ", "Ā", "snow ☃", "😀"].map(value => { try { return new Headers({ label: value }).get("label"); } catch (e) { return e.name; } })',
		fn () => array_map(
			static function ( $value ) {
				try {
					return ( new \SpacePress\FetchHeaders( array( 'label' => $value ) ) )->get( 'label' );
				} catch ( JsError $error ) {
					return $error->jsName;
				}
			},
			array( 'café', 'ÿ', 'Ā', 'snow ☃', '😀' )
		),
	),
	array(
		'(() => { const headers = new Headers({ a: "1" }); const ctx = {}; let seen; headers.forEach(function (value, name, owner) { seen = [this === ctx, value, name, owner === headers]; }, ctx); return seen; })()',
		function () {
			$headers = new \SpacePress\FetchHeaders( array( 'a' => '1' ) );
			$ctx     = new JsObject();
			$seen    = null;
			$visit   = Js::receiverFunction(
				static function ( $receiver, $value, $name, $owner ) use ( &$seen, $ctx, $headers ): void {
					$seen = array( $receiver === $ctx, $value, $name, $owner === $headers );
				}
			);
			Js::dynamicCallMethod( $headers, 'forEach', new JsArray( array( $visit, $ctx ) ) );
			return $seen;
		},
	),
	array(
		'(() => { const headers = new Headers([["b", "2"], ["a", "1"]]); const seen = []; headers.forEach((value, name) => { if (name === "a") { headers.delete("b"); headers.set("c", { toString() { headers.forEach(() => {}); return "3"; } }); } seen.push([name, value]); }); return seen; })()',
		function () {
			$headers = new \SpacePress\FetchHeaders( array( 'b' => '2', 'a' => '1' ) );
			$seen    = array();
			$headers->forEach(
				static function ( $value, $name, $owner ) use ( &$seen ): void {
					if ( 'a' === $name ) {
						$owner->delete( 'b' );
						$owner->set( 'c', new JsObject( array( 'toString' => static function () use ( $owner ) {
							$owner->forEach( static fn () => null );
							return '3';
						} ) ) );
					}
					$seen[] = array( $name, $value );
				}
			);
			return $seen;
		},
	),
	array(
		'(() => { const fromMap = new Headers(new Map([["A", "  x  "], ["b", "2"]])); const fromSet = new Headers(new Set([["C", "3"]])); return [fromMap.get("a"), fromMap.get("b"), fromSet.get("c")]; })()',
		static function () {
			$map = ( new \SpacePress\JsMap() )->set( 'A', '  x  ' )->set( 'b', '2' );
			$set = ( new \SpacePress\JsSet() )->add( new JsArray( array( 'C', '3' ) ) );
			$from_map = new \SpacePress\FetchHeaders( $map );
			$from_set = new \SpacePress\FetchHeaders( $set );
			return array( $from_map->get( 'a' ), $from_map->get( 'b' ), $from_set->get( 'c' ) );
		},
	),
	array(
		'[null, undefined, {x: "v"}].map(init => { try { return new Headers(init).get("x"); } catch (e) { return e.name; } })',
		fn () => array_map(
			static function ( $init ) {
				try {
					return Js::dynamicConstruct( 'Headers', new JsArray( array( $init ) ) )->get( 'x' );
				} catch ( JsError $error ) {
					return $error->jsName;
				}
			},
			array( null, Js::undefined(), new JsObject( array( 'x' => 'v' ) ) )
		),
	),
	array(
		'(() => { const m = new Map([["x", {toString() { m.set("y", "2"); return "1"; }}]]); const h = new Headers(m); return [h.get("x"), h.get("y"), new Headers(new URLSearchParams("z=3")).get("z")]; })()',
		static function () {
			$map = new \SpacePress\JsMap();
			$map->set( 'x', new JsObject( array( 'toString' => static function () use ( $map ) {
				$map->set( 'y', '2' );
				return '1';
			} ) ) );
			$headers = new \SpacePress\FetchHeaders( $map );
			$query   = new \SpacePress\FetchHeaders( \SpacePress\JsUrlSearchParams::construct( 'z=3' ) );
			return array( $headers->get( 'x' ), $headers->get( 'y' ), $query->get( 'z' ) );
		},
	),
	array(
		'(() => { const pair = [{ toString() { pair[1] = "changed"; return "x"; } }, "before"]; return new Headers([pair]).get("x"); })()',
		static function () {
			$pair      = new JsArray();
			$pair->a[] = new JsObject( array( 'toString' => static function () use ( $pair ) {
				$pair->a[1] = 'changed';
				return 'x';
			} ) );
			$pair->a[] = 'before';
			return ( new \SpacePress\FetchHeaders( new JsArray( array( $pair ) ) ) )->get( 'x' );
		},
	),
	array(
		'(() => { const pair = ["x", { toString() { pair.push("extra"); return "v"; } }]; try { return new Headers([pair]).get("x"); } catch (e) { return e.name; } })()',
		static function () {
			$pair      = new JsArray( array( 'x' ) );
			$pair->a[] = new JsObject( array( 'toString' => static function () use ( $pair ) {
				$pair->a[] = 'extra';
				return 'v';
			} ) );
			try {
				return ( new \SpacePress\FetchHeaders( new JsArray( array( $pair ) ) ) )->get( 'x' );
			} catch ( JsError $error ) {
				return $error->jsName;
			}
		},
	),
	// ---- AbortSignal
	array(
		'AbortSignal.any("").aborted',
		static fn () => Js::dynamicStaticCall( 'AbortSignal', 'any', new JsArray( array( '' ) ) )->aborted,
	),
	array(
		'AbortSignal.any([AbortSignal.abort("early"), null]).reason',
		static fn () => \SpacePress\JsAbortSignal::any( array( \SpacePress\JsAbortSignal::aborted( 'early' ), null ) )->reason,
	),
	array(
		'(() => { const c = new AbortController(); let event; let during; c.signal.addEventListener("abort", e => { event = e; during = event.currentTarget === c.signal; }); c.abort(); return [during, event.target === c.signal, event.currentTarget]; })()',
		static function () {
			$c      = new \SpacePress\JsAbortController();
			$event  = null;
			$during = false;
			$c->signal->addEventListener(
				'abort',
				static function ( $e ) use ( $c, &$event, &$during ) {
					$event  = $e;
					$during = Js::dynamicGet( $e, 'currentTarget' ) === $c->signal;
				}
			);
			$c->abort();
			return array( $during, Js::dynamicGet( $event, 'target' ) === $c->signal, Js::dynamicGet( $event, 'currentTarget' ) );
		},
	),
	array(
		'["1", null, 1.5, Infinity, 4294967296].map(value => { try { return AbortSignal.timeout(value).aborted; } catch (error) { return error.name; } })',
		static function () {
			return array_map(
				static function ( $value ) {
					try {
						return \SpacePress\JsAbortSignal::timeout( $value )->aborted;
					} catch ( JsError $error ) {
						return $error->jsName; }
				},
				array( '1', null, 1.5, INF, 4294967296 )
			);
		},
	),
	array(
		'["reason", 5, null, {}].map(reason => { try { AbortSignal.abort(reason).throwIfAborted(); } catch (error) { return error === reason; } })',
		static function () {
			return array_map(
				static function ( $reason ) {
					try {
						\SpacePress\JsAbortSignal::aborted( $reason )->throwIfAborted();
					} catch ( JsError $error ) {
						return Js::thrownValue( $error ) === $reason; }
					return false;
				},
				array( 'reason', 5, null, new JsObject() )
			);
		},
	),
	array(
		'["Created", "café", "snow ☃", "line\nnext", null, undefined].map(statusText => { try { return new Response(null, {statusText}).statusText; } catch (e) { return e.name; } })',
		fn () => array_map(
			static function ( $status_text ) {
				try {
					return \SpacePress\FetchResponse::from( null, new JsObject( array( 'statusText' => $status_text ) ) )->statusText;
				} catch ( JsError $error ) {
					return $error->jsName;
				}
			},
			array( 'Created', 'café', 'snow ☃', "line\nnext", null, Js::undefined() )
		),
	),
	array(
		'[Response.json(null).headers.get("content-type"), Response.json(null, { headers: {"Content-Type": "application/problem+json"} }).headers.get("content-type")]',
		fn () => array( \SpacePress\FetchResponse::from_json( null )->headers->get( 'content-type' ), \SpacePress\FetchResponse::from_json( null, array( 'headers' => array( 'Content-Type' => 'application/problem+json' ) ) )->headers->get( 'content-type' ) ),
	),
	array(
		'[undefined, null, NaN, () => 1, Symbol("x")].map(value => { try { return Response.json(value).ok; } catch (e) { return e.name; } })',
		fn () => array_map(
			static function ( $value ) {
				try {
					return \SpacePress\FetchResponse::from_json( $value )->ok;
				} catch ( JsError $error ) {
					return $error->jsName;
				}
			},
			array( Js::undefined(), null, NAN, static fn () => 1, \SpacePress\JsSymbol::create( new JsArray( array( 'x' ) ) ) )
		),
	),
	array(
		'[199, 200, 201.9, 65736, -65336, 599, 600, null, NaN].map(status => { try { return new Response(null, {status}).status; } catch (e) { return e.name; } })',
		fn () => array_map(
			static function ( $status ) {
				try {
					return \SpacePress\FetchResponse::from( null, new JsObject( array( 'status' => $status ) ) )->status;
				} catch ( JsError $error ) {
					return $error->jsName;
				}
			},
			array( 199, 200, 201.9, 65736, -65336, 599, 600, null, NAN )
		),
	),
	// ---- JSON
	array(
		'JSON.stringify({a: [1, {b: 2}], c: "x/é \"", d: 1.0, e: NaN, f: -0, g: [], h: 1e21, i: () => 1, j: [() => 1, Infinity]}, null, 2)',
		fn () => Js::jsonStringify(
			array(
				'a' => array( 1, array( 'b' => 2 ) ),
				'c' => "x/é\u{2028}\"",
				'd' => 1.0,
				'e' => NAN,
				'f' => -0.0,
				'g' => array(),
				'h' => 1e21,
				'i' => fn () => 1,
				'j' => array( fn () => 1, INF ),
			),
			2
		),
	),
	array(
		'[JSON.stringify([1, [2]], null, "\t"), JSON.stringify({a: 1}, null, 20), JSON.stringify({a: 1}, null, "abcd🙂🙂🙂🙂"), JSON.stringify({b: 1, 2: 1, 1: 1}), JSON.stringify(() => 1), JSON.stringify("\u0007"), JSON.stringify([1], null, 0), JSON.stringify(0.1 + 0.2)]',
		fn () => array(
			Js::jsonStringify( array( 1, array( 2 ) ), "\t" ),
			Js::jsonStringify( array( 'a' => 1 ), 20 ),
			Js::jsonStringify( array( 'a' => 1 ), 'abcd🙂🙂🙂🙂' ),
			Js::jsonStringify(
				array(
					'b' => 1,
					2   => 1,
					1   => 1,
				)
			),
			Js::jsonStringify( fn () => 1 ),
			Js::jsonStringify( "\u{7}" ),
			Js::jsonStringify( array( 1 ), 0 ),
			Js::jsonStringify( 0.1 + 0.2 ),
		),
	),
	array( 'JSON.parse("{\"a\": [1, 2.5, null, \"x\"], \"b\": {\"c\": true}}")', fn () => Js::jsonParse( '{"a": [1, 2.5, null, "x"], "b": {"c": true}}' ) ),
	// {} stays an object through parse and stringify, also beside a key PHP objects can't hold ("\u0000k").
	// sameJson: structural equality that tells {} from [] (two decoded {} are equal; {} is not []).
	array(
		'[JSON.stringify({a:{}}) === JSON.stringify({a:{}}), JSON.stringify({a:{}}) === JSON.stringify({a:[]}), JSON.stringify([1,{}]) === JSON.stringify([1,{}])]',
		fn () => array( Js::sameJson( Js::decodeJson( '{"a":{}}' ), Js::decodeJson( '{"a":{}}' ) ), Js::sameJson( Js::decodeJson( '{"a":{}}' ), Js::decodeJson( '{"a":[]}' ) ), Js::sameJson( Js::decodeJson( '[1,{}]' ), Js::decodeJson( '[1,{}]' ) ) ),
	),
	array( 'JSON.stringify(JSON.parse(JSON.stringify({ a: {}, b: [], [String.fromCharCode(0) + "k"]: { e: {} } })))', fn () => Js::jsonStringify( Js::jsonParse( '{"a":{},"b":[],"\\u0000k":{"e":{}}}' ) ) ),
	array( 'JSON.parse("{bad")', fn () => Js::jsonParse( '{bad' ) ),
	// A long string literal next to -0: the sign survives, and the text is not limited by a regex.
	array(
		'(() => { const v = JSON.parse(JSON.stringify(["a\\"b".repeat(400000)]).slice(0, -1) + ", -0, \"-0\"]"); return [v[0].length, Object.is(v[1], -0), v[2]]; })()',
		function () {
			$v = Js::jsonParse( substr( json_encode( array( str_repeat( 'a"b', 400000 ) ) ), 0, -1 ) . ', -0, "-0"]' );
			return array( mb_strlen( Js::dynamicGet( $v, '0' ) ), ( static fn ( $z ) => is_float( $z ) && 0.0 === $z && fdiv( 1.0, $z ) < 0 )( Js::dynamicGet( $v, '1' ) ), Js::dynamicGet( $v, '2' ) ); },
	),

	// ---- dates
	array(
		'["2020-01-01", "2020-01-01T10:00", "2020-02", "2021-02-30", "2020-13-01", "2020-01-01T24:00:00Z", "2020-01-01T24:00:01Z", "2020-01-01T24:00:00.0000Z", "2020-01-01T24:00:00.0001Z", "+002020-01-01", "-000001-01-01T00:00:00Z", "2020-01-01T10:00:00.123456Z", "2020-01-01T10:00:00+05:30"].map(s => new Date(s).getTime())',
		fn () => array_map( Js::date( ... ), array( '2020-01-01', '2020-01-01T10:00', '2020-02', '2021-02-30', '2020-13-01', '2020-01-01T24:00:00Z', '2020-01-01T24:00:01Z', '2020-01-01T24:00:00.0000Z', '2020-01-01T24:00:00.0001Z', '+002020-01-01', '-000001-01-01T00:00:00Z', '2020-01-01T10:00:00.123456Z', '2020-01-01T10:00:00+05:30' ) ),
	),
	array(
		'[1n, Symbol.iterator, { valueOf: () => 1n }].map(value => { try { return new Date(value).getTime(); } catch (error) { return error.name; } })',
		static function () {
			$big = \SpacePress\JsBigInt::of( '1' );
			return array_map(
				static function ( $value ) {
					try {
						return Js::dynamicConstruct( 'Date', new JsArray( array( $value ) ) )->getTime();
					} catch ( JsError $error ) {
						return $error->jsName; }
				},
				array( $big, \SpacePress\JsSymbol::wellKnown( 'iterator' ), new JsObject( array( 'valueOf' => static fn () => $big ) ) )
			);
		},
	),
	array(
		'[Date.UTC(), Date.UTC(99.9, 1, 1.8), Date.UTC(2023, Infinity), Date.UTC(2024, 0, 1, 0, 0, 0, 1, Symbol.iterator), Date.UTC(0, -1)]',
		static fn () => array( Js::dateUTC(), Js::dateUTC( 99.9, 1, 1.8 ), Js::dateUTC( 2023, INF ), Js::dateUTC( 2024, 0, 1, 0, 0, 0, 1, \SpacePress\JsSymbol::wellKnown( 'iterator' ) ), Js::dateUTC( 0, -1 ) ),
	),
	array(
		'(() => { const seen = []; const month = { valueOf() { seen.push("month"); return 0; } }; return [Date.UTC(NaN, month), new Date(NaN, month).getTime(), seen]; })()',
		static function () {
			$seen  = array();
			$month = new JsObject(
				array( 'valueOf' => static function () use ( &$seen ) {
					$seen[] = 'month';
					return 0;
				} )
			);
			return array( Js::dateUTC( NAN, $month ), Js::dynamicConstruct( 'Date', new JsArray( array( NAN, $month ) ) )->getTime(), $seen );
		},
	),
	array(
		'["setHours", "setUTCHours", "setUTCMinutes"].map(method => { const date = new Date(0); return date[method](1, { valueOf() { date.setTime(Date.UTC(2010, 5, 12)); return 2; } }); })',
		static function () {
			$old = date_default_timezone_get();
			date_default_timezone_set( 'UTC' );
			try {
				return array_map(
					static function ( $method ) {
						$date   = new \SpacePress\JsDate( 0 );
						$second = new JsObject(
							array( 'valueOf' => static function () use ( $date ) {
								$date->setTime( Js::dateUTC( 2010, 5, 12 ) );
								return 2;
							} )
						);
						return $date->$method( 1, $second );
					},
					array( 'setHours', 'setUTCHours', 'setUTCMinutes' )
				);
			} finally {
				date_default_timezone_set( $old );
			}
		},
	),
	array(
		'(() => { const old = process.env.TZ; try { process.env.TZ = "Etc/GMT-1"; const max = Date.parse("+275760-09-13T00:30"); process.env.TZ = "Etc/GMT+1"; return [max, Date.parse("-271821-04-19T23:30")]; } finally { process.env.TZ = old; } })()',
		static function () {
			$old = date_default_timezone_get();
			try {
				date_default_timezone_set( 'Etc/GMT-1' );
				$max = Js::dateParse( '+275760-09-13T00:30' );
				date_default_timezone_set( 'Etc/GMT+1' );
				return array( $max, Js::dateParse( '-271821-04-19T23:30' ) );
			} finally {
				date_default_timezone_set( $old );
			}
		},
	),
	array(
		'(() => { const old = process.env.TZ; process.env.TZ = "America/New_York"; try { return [new Date(2024, 10, 3, 1, 30).toISOString(), new Date("2024-03-10T02:30").toISOString(), Date.parse("2000-01-01"), Date.parse("2000-01-01."), Date.parse("Jan 1 2000 (UTC).")]; } finally { process.env.TZ = old; } })()',
		static function () {
			$old = date_default_timezone_get();
			date_default_timezone_set( 'America/New_York' );
			try {
				return array(
					Js::dynamicConstruct( 'Date', new JsArray( array( 2024, 10, 3, 1, 30 ) ) )->toISOString(),
					Js::iso( Js::dateParse( '2024-03-10T02:30' ) ),
					Js::dateParse( '2000-01-01' ),
					Js::dateParse( '2000-01-01.' ),
					Js::dateParse( 'Jan 1 2000 (UTC).' )
				);
			} finally {
				date_default_timezone_set( $old );
			}
		},
	),
	array( '[new Date(1.9).getTime(), new Date(8.64e15 + 1).getTime(), new Date(null).getTime()]', fn () => array( Js::date( 1.9 ), Js::date( 8.64e15 + 1 ), Js::date( null ) ) ),
	array(
		'[0, -1, 1e12, 8.64e15, -8.64e15, -62198755200000, 253402300800000].map(ms => new Date(ms).toISOString())',
		fn () => array_map( Js::iso( ... ), array( 0, -1, 1e12, 8.64e15, -8.64e15, -62198755200000, 253402300800000 ) ),
	),
	array( 'new Date(NaN).toISOString()', fn () => Js::iso( NAN ) ),
);

foreach ( array(
	array( '+0', '-1', '+12', '-32', '+99', '-100', '+31' ),
	array( '@0', '@1', '@12', '@32', '@50', '@1/2', '@31' ),
	array( '2020T00:00', '2020T23:59', '2020T24:00', '2000T00:00:00', '020T00:00', '2020-03T00:00', ' 2020T00:00 ', '+002020T12:00Z', '2020t12:00z', '2020-03T00:00+0530' ),
	array( 'Jan 0 2000', '0 January 49 GMT', 'Wed, 00 Dec 99 23:59:59', 'Jan 1 0', '1 Jan 0' ),
	array( 'Jan 1 2000 +0530', '1 January 49 -0700', 'Jan 1 2000 00:00 +0530', 'Jan 1 2000 GMT+0530' ),
	array( 'Jan 32 1', '32 Feb 1', 'Jan 33 1', 'Jan 32 49', 'Jan 32 01', 'Jan 0 1', '2000 Jan 1', 'Jan 2000 1', 'Jan 0', 'Jan 31', 'Jan 1 2000Z', 'Jan 1 2000,', '1 Jan 2024Z', 'Jan 01 10:00' ),
	array( 'Jan 32 1 01:00PM', 'Jan 32 01:00GMT', 'Jan 32 01:00Z', 'Jan 32 1 01:00 PM', 'Jan 32 01:00 GMT' ),
	array( '0001-01-00', '0001-01-32', '0001-13-01', '0002-01-00', '0010-01-00', '0099-01-00', '0001-13', '0001-01-00T00:00', '+000001-01-00', '+000001-13' ),
	array( '-000000-00-01', '-000000-01-01', '-000000-01-31', '-000000-12-31', '-000000-13-01', '-000000-01-01T00:00:00Z', '-000000-03' ),
	array( '0', '12', '32', '50', '100', '999', '13', '31' ),
	array( '1970 01', '1970 1 1', '2000 12 31', '2000 13 1', '2000 1 32', '0013 01 01', '0001 02 03', '2000 1 1 1999', '2024 03 10 +0500', '2000 1 1 1:00pm', '2000 1 1 1:00 P.M.', '2000 1 1 EST +0200' ),
	array( '2020-01-01T12:34:56Z junk', 'Jan 1 2000 GMT+0100foo', '2020-01-01T12:34:56Z', 'Jan 1 2000 GMT+0100', 'Jan 1 2000 UTC+0100', 'Jan 1 2000 GMT +0100', '2000/1/1 GMT+0100 (UTC)', '1/1/2000 (EST)' ),
	array( 'Jan 1 2000.', 'Jan 1 2000 GMT.', 'Jan 1 2000 foo.', '01 Jan 50.', '50.', '2000-01-01T00:00:00Z.', '2000-01-01 11:22:33.' ),
	array( 'Jan 1 2000 UT', 'Jan 1 2000 CET', 'Jan 1 2000 EET', 'Jan 1 2000 EST', 'Jan 1 2000 PST', 'Jan 1 2000 GMT EST' ),
	array( 'Fri Jan 01 1970', 'Mon, 01 Jan 2000 00:00:00 GMT', 'Thu Jan 01 1970', 'Friday Jan 01 1970' ),
	array( '01 Jan 49', '01 Jan 50', '01 Jan 60', '01 Jan 99', 'Jan 01, 50', '01 January 50', '2000 Jan', '2000 January' ),
	array( '2000/00/01', '2000/01/00', '00/01/2000', '01/00/2000', '2000/03/01', '01/02/50', '2000/01/00 12:00' ),
	array( '2000-01-01 23:59:60', 'Thu, 01 Jan 1970 00:00:60 GMT', '2000-01-01 23:59:59', 'Thu, 01 Jan 1970 00:00:59 GMT', '1 Jan 2000 12:34:60.012 GMT', '1 Jan 2000 12:34:60.123 GMT' ),
) as $dates ) {
	$cases[] = array( json_encode( $dates ) . '.map(Date.parse)', static fn () => array_map( Js::dateParse( ... ), $dates ) );
}

$deviations = array(
	array(
		'new Boolean through a stored reference throws the wrapper-object message',
		function () {
			try {
				Js::dynamicConstruct( Js::booleanFunction(), new JsArray( array( false ) ) );
				return 'no throw'; } catch ( JsError $e ) {
				return array( $e->jsName, str_contains( $e->getMessage(), 'creates a wrapper object' ) ); }
		},
		array( 'TypeError', true ),
	),
	array(
		'dynamic JSON replacer fails explicitly',
		fn () => Js::dynamicStaticCall(
			'JSON',
			'stringify',
			new JsArray(
				array(
					new JsObject(
						array(
							'public'  => 1,
							'private' => 2,
						)
					),
					new JsArray( array( 'public' ) ),
				)
			)
		),
		array( '$err' => 'TypeError' ),
	),
	array( 'dynamic JSON reviver fails explicitly', fn () => Js::dynamicStaticCall( 'JSON', 'parse', new JsArray( array( '{}', static fn ( $k, $v ) => $v ) ) ), array( '$err' => 'TypeError' ) ),
	array( 'dynamic Date component overload constructs a Date', fn () => Js::dynamicConstruct( 'Date', new JsArray( array( 2020, 0 ) ) )->milliseconds, 1577836800000 ),
	array( 'dynamic Date string coercion formats through array join', fn () => Js::dynamicCallMethod( new JsArray( array( new \SpacePress\JsDate( 0 ) ) ), 'join', new JsArray() ), 'Thu Jan 01 1970 00:00:00 GMT+0000 (Coordinated Universal Time)' ),
	array( 'dynamic nondecimal fraction formatting fails explicitly', fn () => Js::dynamicCallMethod( 2.5, 'toString', new JsArray( array( 16 ) ) ), array( '$err' => 'TypeError' ) ),
	array( 'dynamic nondecimal formatting of unsafe integers fails explicitly', fn () => Js::dynamicCallMethod( 2 ** 60, 'toString', new JsArray( array( 2 ) ) ), array( '$err' => 'TypeError' ) ),
	array( 'dynamic Error cause fails explicitly', fn () => Js::dynamicConstruct( 'Error', new JsArray( array( 'message', new JsObject( array( 'cause' => Js::undefined() ) ) ) ) ), array( '$err' => 'TypeError' ) ),
	array( 'an undefined operation result retains its success envelope', fn () => \SpacePress\Response::json( Js::undefined() )->http()[2], '{"data":null}' ),
	array(
		'inherited Error cause is refused',
		function () {
					$base = new \SpacePress\JsClass( null, null, static fn ( $i ) => null, array( 'cause' => static fn ( $i ) => null ), array(), new JsObject() );
					$class = new \SpacePress\JsClass( $base, null, static fn ( $i ) => null, array(), array(), new JsObject() );
					return Js::dynamicConstruct( 'Error', new JsArray( array( 'x', $class->construct() ) ) ); },
		array( '$err' => 'TypeError' ),
	),
	array(
		'array Error cause is refused',
		function () {
					$a = new JsArray();
					$a->p['cause'] = 42;
					return Js::dynamicConstruct( 'Error', new JsArray( array( 'x', $a ) ) ); },
		array( '$err' => 'TypeError' ),
	),
	array( 'unsupported legacy control escapes are refused', fn () => Js::re( '\\c0', '' ), array( '$err' => 'SyntaxError' ) ),
	array( 'error stack is its header line', fn () => Js::dynamicGet( new JsError( 'x', 'TypeError' ), 'stack' ), 'TypeError: x' ),
	array( 'non-ISO Date strings parse via DateTimeImmutable', fn () => Js::date( 'Mon, 25 Dec 1995 13:30:00 GMT' ), 819898200000 ),
);

// A JavaScript function is always a Closure. A PHP callable string or [class, method] array reaching
// a callback parameter is refused before PHP can call the function it names.
$phpCallables    = array(
	'strrev'                => 'strrev',
	'sprintf'               => 'sprintf',
	'a static method array' => array( Js::class, 'typeOf' ),
);
$callbackHelpers = array(
	'map'                   => fn ( $f ) => Js::map( new JsArray( array( 'a' ) ), $f ),
	'filter'                => fn ( $f ) => Js::filter( new JsArray( array( 'a' ) ), $f ),
	'find'                  => fn ( $f ) => Js::find( new JsArray( array( 'a' ) ), $f ),
	'findIndex'             => fn ( $f ) => Js::findIndex( new JsArray( array( 'a' ) ), $f ),
	'findLast'              => fn ( $f ) => Js::findLast( new JsArray( array( 'a' ) ), $f ),
	'findLastIndex'         => fn ( $f ) => Js::findLastIndex( new JsArray( array( 'a' ) ), $f ),
	'some'                  => fn ( $f ) => Js::some( new JsArray( array( 'a' ) ), $f ),
	'every'                 => fn ( $f ) => Js::every( new JsArray( array( 'a' ) ), $f ),
	'forEach'               => fn ( $f ) => Js::forEach( new JsArray( array( 'a' ) ), $f ),
	'reduce'                => fn ( $f ) => Js::reduce( new JsArray( array( 'a' ) ), $f, '' ),
	'flatMap'               => fn ( $f ) => Js::flatMap( new JsArray( array( 'a' ) ), $f ),
	'from'                  => fn ( $f ) => Js::from( new JsArray( array( 'a' ) ), $f ),
	'range'                 => fn ( $f ) => Js::range( 1, $f ),
	'replace'               => fn ( $f ) => Js::replace( 'a', 'a', $f ),
	'replaceAll'            => fn ( $f ) => Js::replaceAll( 'a', 'a', $f ),
	'replace with a RegExp' => fn ( $f ) => Js::replace( 'a', Js::re( 'a', 'g' ), $f ),
	'Headers forEach'       => fn ( $f ) => ( new \SpacePress\FetchHeaders( array( 'a' => 'b' ) ) )->forEach( $f ),
);
foreach ( $callbackHelpers as $helper => $call ) {
	foreach ( $phpCallables as $label => $callable ) {
		// A string replacement is a template (below), never a function name.
		if ( str_starts_with( $helper, 'replace' ) && is_string( $callable ) ) {
			continue; }
		$deviations[] = array(
			"$helper refuses the PHP callable $label",
			static function () use ( $call, $callable ) {
				// The parameter type refuses it. An ArgumentCountError is a TypeError too, but it means
				// PHP already called the function.
				try {
					$call( $callable );
					return 'called';
				} catch ( \TypeError $e ) {
					return preg_match( '/Argument #\d+ \(\$\w+\) must be of type \??Closure\b/', $e->getMessage() ) === 1 ? 'refused' : $e->getMessage(); }
			},
			'refused',
		);
	}
}
// A replacement string stays a template: '$&' is not a callable, even when it names a function.
$deviations[] = array( 'a replacement naming a PHP function is a template', fn () => array( Js::replace( 'a', 'a', 'strtoupper' ), Js::replaceAll( 'aa', 'a', 'sprintf' ), Js::replace( 'a', Js::re( 'a', 'g' ), 'strrev' ) ), array( 'strtoupper', 'sprintfsprintf', 'strrev' ) );
// The check compiled code wraps around every function value it did not build itself.
foreach ( $phpCallables as $label => $callable ) {
	$deviations[] = array( "Js::callback refuses the PHP callable $label", fn () => Js::callback( $callable ), array( '$err' => 'TypeError' ) );
}
$deviations[] = array( 'Js::callback passes a closure through', fn () => Js::map( new JsArray( array( 'a' ) ), Js::callback( static fn ( $v ) => "$v!" ) )->a, array( 'a!' ) );

// Map retains its sparse-result refusal. The other walks can handle a missing tail.
$deviations[] = array(
	'map rejects a removed index that would leave a hole in the result',
	static function () {
		$a = new JsArray( array( 1, 2 ) );
		return Js::map(
			$a,
			static function ( $value ) use ( $a ) {
				Js::pop( $a );
				return $value;
			}
		);
	},
	array( '$err' => 'RangeError' ),
);
$walks = array( 'map', 'filter', 'forEach', 'some', 'every', 'reduce', 'flatMap', 'find', 'findIndex', 'findLast', 'findLastIndex' );
foreach ( $walks as $method ) {
	$invoke = static fn ( JsArray $a, callable $visit ) => 'reduce' === $method
		? Js::reduce( $a, static fn ( $acc, $v, $i, $source ) => $visit( $v, $i, $source ), 0 )
		: Js::$method( $a, $visit );
	$jsCallback   = 'reduce' === $method ? '(acc, v, i, source)' : '(v, i, source)';
	$truth        = 'every' === $method ? 'true' : 'false';
	$extra        = 'reduce' === $method ? ', 0' : '';
	$cases[]      = array(
		"(() => { const a = [1,2,3]; const seen = []; const result = a.$method($jsCallback => { a.push(9); seen.push([v,i,source === a]); return $truth; }$extra); return [result ?? null, seen, a]; })()",
		static function () use ( $method, $invoke ) {
			$a      = new JsArray( array( 1, 2, 3 ) );
			$seen       = array();
			$result = $invoke(
				$a,
				static function ( $v, $i, $source ) use ( $a, &$seen, $method ) {
					Js::push( $a, 9 );
					$seen[] = array( $v, $i, $source === $a );
					return 'every' === $method;
				}
			);
			return array( $result, $seen, $a );
		},
	);
	if ( 'map' !== $method ) {
		$cases[] = array(
			"(() => { const a = [null,2,3]; const seen = []; const result = a.$method($jsCallback => { if (!seen.length) { a.pop(); a.pop(); } seen.push([String(v),i,source === a]); return $truth; }$extra); return [result, seen, a]; })()",
			static function () use ( $method, $invoke ) {
				$a      = new JsArray( array( null, 2, 3 ) );
				$seen   = array();
				$result = $invoke(
					$a,
					static function ( $v, $i, $source ) use ( $a, &$seen, $method ) {
						if ( array() === $seen ) {
							Js::pop( $a );
							Js::pop( $a ); }
						$seen[] = array( Js::str( $v ), $i, $source === $a );
						return 'every' === $method;
					}
				);
				return array( $result, $seen, $a );
			},
		);
	}
}
foreach ( array( 'register ready', 'register error', 'emit error', 'throw' ) as $scenario ) {
	$deviations[] = array(
		"events.once keeps cancellation private and terminal during $scenario",
		static function () use ( $scenario ) {
			$events  = \SpacePress\Node\Module::get( 'events' );
			$emitter = $events->member( 'EventEmitter' )->construct();
			$signal  = new \SpacePress\JsAbortSignal();
			$on      = Js::dynamicMethod( $emitter, 'on' );
			$on( 'newListener', static function ( $name ) use ( $signal, $scenario ) {
				if ( "register $name" === $scenario ) {
					$signal->signalAbort( 'stop' );
				}
			} );
			$on( 'removeListener', static function ( $name ) use ( $emitter, $scenario ) {
				if ( 'ready' === $name ) {
					if ( 'throw' === $scenario ) {
						throw new JsError( 'observer' );
					}
					if ( 'emit error' === $scenario ) {
						Js::dynamicMethod( $emitter, 'emit' )( 'error', new JsError( 'reentrant' ) );
					}
				}
			} );
			$wait = $events->call( 'once', array( $emitter, 'ready', new JsObject( array( 'signal' => $signal ) ) ) );
			$wait->then( null, null, false );
			$visible = $events->call( 'getEventListeners', array( $signal, 'abort' ) );
			$thrown  = null;
			try {
				$signal->signalAbort( 'stop' );
			} catch ( JsError $error ) {
				$thrown = $error->getMessage();
			}
			$count = Js::dynamicMethod( $emitter, 'listenerCount' );
			return array( count( $visible->a ), $wait->result->node_code ?? null, $wait->result->cause ?? null, $count( 'ready' ), $count( 'error' ), $thrown );
		},
		array( 0, 'ABORT_ERR', 'stop', 0, 0, 'throw' === $scenario ? 'observer' : null ),
	);
}
$deviations[] = array(
	'events.once returns the setup rejection even if rollback throws',
	static function () {
		$events  = \SpacePress\Node\Module::get( 'events' );
		$emitter = $events->member( 'EventEmitter' )->construct();
		$signal  = new \SpacePress\JsAbortSignal();
		$on      = Js::dynamicMethod( $emitter, 'on' );
		$on( 'newListener', static function ( $name ) {
			if ( 'error' === $name ) {
				throw new JsError( 'setup' );
			}
		} );
		$on( 'removeListener', static function () {
			throw new JsError( 'rollback' );
		} );
		$wait = $events->call( 'once', array( $emitter, 'ready', new JsObject( array( 'signal' => $signal ) ) ) );
		$wait->then( null, null, false );
		return array( $wait->result->getMessage(), Js::dynamicMethod( $emitter, 'listenerCount' )( 'ready' ) );
	},
	array( 'setup', 0 ),
);
$deviations[] = array(
	'calling a stale events.once listener cannot detach a newer wait on the same signal',
	static function () {
		$events  = \SpacePress\Node\Module::get( 'events' );
		$emitter = $events->member( 'EventEmitter' )->construct();
		$signal  = new \SpacePress\JsAbortSignal();
		$args    = array( $emitter, 'ready', new JsObject( array( 'signal' => $signal ) ) );
		$first   = $events->call( 'once', $args );
		$stale   = Js::dynamicMethod( $emitter, 'listeners' )( 'ready' )->a[0];
		Js::dynamicMethod( $emitter, 'emit' )( 'ready', 'first' );
		$next = $events->call( 'once', $args );
		$next->then( null, null, false );
		$stale();
		$signal->signalAbort( 'stop' );
		return array( $first->result->a, $next->result->node_code ?? null );
	},
	array( array( 'first' ), 'ABORT_ERR' ),
);
$deviations[] = array(
	'AbortSignal runs dependent listeners before reporting the original listener error',
	static function () {
		$source = new \SpacePress\JsAbortSignal();
		$next   = \SpacePress\JsAbortSignal::any( array( $source ) );
		$seen   = array();
		$source->addEventListener( 'abort', static function () {
			throw new JsError( 'source-error' );
		} );
		$next->addEventListener( 'abort', static function () use ( &$seen ) {
			$seen[] = 'dependent';
		} );
		try {
			$source->signalAbort( 'reason' );
		} catch ( JsError $error ) {
			$seen[] = $error->getMessage(); }
		return $seen;
	},
	array( 'dependent', 'source-error' ),
);
$deviations[] = array( 'past-end writes reject sparse arrays', fn () => Js::setAt( new JsArray( array( 1 ) ), 2, 9 ), array( '$err' => 'RangeError' ) );
$deviations[] = array(
	'compound index write rejects a sparse result',
	static function () {
		$a   = new JsArray( array( 'a' ) );
		$old = Js::get( $a, 2 );
		return Js::setAt( $a, 2, Js::str( $old ) . 'x' );
	},
	array( '$err' => 'RangeError' ),
);
$deviations[] = array(
	'index increment rejects a sparse result',
	static function () {
		$a   = new JsArray( array( 1 ) );
		$old = Js::get( $a, 5 ) ?? NAN;
		return Js::setAt( $a, 5, Js::add( $old, 1 ) );
	},
	array( '$err' => 'RangeError' ),
);
$deviations[] = array( 'fractional writes reject named array properties', fn () => Js::setAt( new JsArray( array( 1 ) ), 0.5, 9 ), array( '$err' => 'RangeError' ) );
$cases[]      = array(
	'(() => { const a = [1,2]; return [a.map((v,i) => { if (i === 1) a.pop(); return v; }), a]; })()',
	static function () {
		$a      = new JsArray( array( 1, 2 ) );
		$result = Js::map(
			$a,
			static function ( $v, $i ) use ( $a ) {
				if ( 1 === $i ) {
					Js::pop( $a );
				} return $v;
			}
		);
		return array( $result, $a );
	},
);
$cases[]      = array(
	'(() => { const a = [1,2,3]; return a.some(v => { a.pop(); a.pop(); return true; }); })()',
	static function () {
		$a = new JsArray( array( 1, 2, 3 ) );
		return Js::some(
			$a,
			static function () use ( $a ) {
				Js::pop( $a );
				Js::pop( $a );
				return true;
			}
		);
	},
);
$cases[]      = array(
	'(() => { const a = [1,2,3]; return a.findLast(v => { a.pop(); return false; }) ?? null; })()',
	static function () {
		$a = new JsArray( array( 1, 2, 3 ) );
		return Js::findLast(
			$a,
			static function () use ( $a ) {
				Js::pop( $a );
				return false;
			}
		);
	},
);
$cases[]      = array(
	'(() => { const calls = []; const a = [3, 2, 1, 5, 4].sort((x, y) => { calls.push(x + ":" + y); return x - y; }); return [a, calls]; })()',
	static function () {
		$calls = new JsArray();
		$a     = Js::sort(
			new JsArray( array( 3, 2, 1, 5, 4 ) ),
			static function ( $x, $y ) use ( $calls ) {
				Js::push( $calls, $x . ':' . $y );
				return $x - $y;
			}
		);
		return array( $a, $calls );
	},
);
$cases[]      = array(
	'(() => { try { ["b", "c", "a"].sort("strcmp"); return "sorted"; } catch (e) { return e.name; } })()',
	static function () {
		try {
			Js::sort( new JsArray( array( 'b', 'c', 'a' ) ), 'strcmp' );
			return 'sorted';
		} catch ( JsError $e ) {
			return $e->jsName; }
	},
);
$cases[]      = array( '[{b: 1}, [2], {a: 0}, [10]].sort()', fn () => Js::sort( jsValue( array( array( 'b' => 1 ), array( 2 ), array( 'a' => 0 ), array( 10 ) ) ) ) );
$cases[]      = array(
	'[[1, NaN, 0, -Infinity].sort((x, y) => x - y), [{k: "b"}, {k: 2}, {k: "a"}].sort((x, y) => x.k - y.k).map(o => o.k)]',
	fn () => array(
		Js::sort( new JsArray( array( 1, NAN, 0, -INF ) ), Js::sortComparator( static fn ( $x, $y ) => $x - $y, array(), false ) ),
		Js::map( Js::sort( jsValue( array( array( 'k' => 'b' ), array( 'k' => 2 ), array( 'k' => 'a' ) ) ), Js::sortComparator( static fn ( $x, $y ) => Js::toNumber( $x->p['k'] ) - Js::toNumber( $y->p['k'] ), array( 'k' ), false ) ), fn ( $row ) => $row->p['k'] ),
	),
);
$deviations[] = array( 'borrowed methods cannot change families', fn () => Js::dynamicCallMethod( Js::dynamicGet( new JsArray(), 'includes' ), 'call', new JsArray( array( 'abc', 'ab' ) ) ), array( '$err' => 'TypeError' ) );
$cases[]      = array(
	'(() => { const f = Set.prototype.has; const bind = f.bind; return bind.call(f, new Set(["first"]), "first")("second"); })()',
	function () {
		$callable = Js::builtin_method_value( 'Set', 'has' );
		$bind     = Js::dynamicGet( $callable, 'bind' );
		$set      = Js::dynamicConstruct( 'Set', new JsArray( array( new JsArray( array( 'first' ) ) ) ) );
		$bound    = Js::dynamicCallMethod( $bind, 'call', new JsArray( array( $callable, $set, 'first' ) ) );
		return Js::dynamicCall( $bound, new JsArray( array( 'second' ) ) );
	}
);
$deviations[] = array( 'binding arbitrary functions is unsupported', fn () => Js::dynamicCallMethod( static fn () => 1, 'bind', new JsArray() ), array( '$err' => 'TypeError' ) );
$cases[]      = array( '[Array.from("a🙂b"), [1,2].with(-1, 9), [1,2].toReversed()]', fn () => array( Js::from( 'a🙂b' ), Js::with( new JsArray( array( 1, 2 ) ), -1, 9 ), Js::toReversed( new JsArray( array( 1, 2 ) ) ) ) );
$cases[]      = array(
	'(() => { const a = [1]; const n = a.push(2); const x = a.pop(); const m = a.unshift(0); const y = a.shift(); return [n,x,m,y,a]; })()',
	static function () {
		$a = new JsArray( array( 1 ) );
		$n = Js::push( $a, 2 );
		$x = Js::pop( $a );
		$m = Js::unshift( $a, 0 );
		$y = Js::shift( $a );
		return array( $n, $x, $m, $y, $a );
	},
);


$cases[]      = array(
	'(() => { const p = {x:1}; const a = [[p]]; const flat = a.flat(); flat[0].x = 2; return [flat, a]; })()',
	static function () {
		$p                  = new JsObject( array( 'x' => 1 ) );
		$a                  = new JsArray( array( new JsArray( array( $p ) ) ) );
		$flat               = Js::flat( $a );
		$flat->a[0]->p['x'] = 2;
		return array( $flat, $a );
	},
);
$cases[]      = array(
	'(() => { const a = [3,1,2]; return [a.toSorted((x,y) => x-y), a.concat([4],5), a]; })()',
	static function () {
		$a = new JsArray( array( 3, 1, 2 ) );
		return array( Js::toSorted( $a, Js::sortComparator( static fn ( $x, $y ) => $x - $y, array(), false ) ), Js::concat( $a, new JsArray( array( 4 ) ), 5 ), $a );
	},
);
$cases[]      = array(
	'(() => { const p = {x:1}; const array = [p,p]; array.extra = p; const set = new Set([p]); set.add(set); const map = new Map([[p,set]]); map.set(map,p); const date = new Date(0); const source = {array,set,map,date,again:date}; const copy = structuredClone(source); copy.array[0].x = 2; copy.set.add("new"); copy.map.set("new",3); return [copy.array[0] === copy.array[1], copy.array.extra === copy.array[0], p.x, copy.array, set.size, copy.set.size, map.size, copy.map.size, copy.set.has(copy.set), copy.map.get(copy.array[0]) === copy.set, copy.map.get(copy.map) === copy.array[0], copy.date !== date, copy.date === copy.again, copy.date.getTime()]; })()',
	static function () {
		$p                 = new JsObject( array( 'x' => 1 ) );
		$array             = new JsArray( array( $p, $p ) );
		$array->p['extra'] = $p;
		$set               = new \SpacePress\JsSet();
		$set->add( $p )->add( $set );
		$map = new \SpacePress\JsMap();
		$map->set( $p, $set )->set( $map, $p );
		$date                         = new \SpacePress\JsDate( 0 );
		$copy                         = Js::clone(
			new JsObject(
				array(
					'array' => $array,
					'set'   => $set,
					'map'   => $map,
					'date'  => $date,
					'again' => $date,
				)
			)
		);
		$items                        = $copy->p;
		$items['array']->a[0]->p['x'] = 2;
		$items['set']->add( 'new' );
		$items['map']->set( 'new', 3 );
		return array( $items['array']->a[0] === $items['array']->a[1], $items['array']->p['extra'] === $items['array']->a[0], $p->p['x'], $items['array'], $set->size(), $items['set']->size(), $map->size(), $items['map']->size(), $items['set']->has( $items['set'] ), $items['map']->get( $items['array']->a[0] ) === $items['set'], $items['map']->get( $items['map'] ) === $items['array']->a[0], $items['date'] !== $date, $items['date'] === $items['again'], $items['date']->milliseconds );
	},
);
$cases[]      = array( '(function () { return structuredClone(arguments); })(1)', fn () => Js::clone( Js::arguments( array( 1 ) ) ) );
$deviations[] = array(
	'detached collection and arguments graphs retain identity only within the copy',
	static function () {
		$set  = new \SpacePress\JsSet();
		$map  = new \SpacePress\JsMap();
		$args = Js::arguments( array( $set ) );
		$set->add( $map );
		$map->set( $args, $set );
		$args->length = new JsObject( array( 'nested' => $set ) );
		$copy         = Js::detach( $args );
		$copied_set    = $copy->a[0];
		$copied_map    = $copied_set->values()[0];
		$copied_set->add( 2 );
		return array( $copy !== $args, $set->size(), $copied_set->size(), $copied_map->get( $copy ) === $copied_set, $copy->length !== $args->length, $copy->length->p['nested'] === $copied_set );
	},
	array( true, 1, 2, true, true, true ),
);

// ---------------------------------------------------------------- run node once

$node    = getenv( 'NODE' ) ?: 'node';
$prelude = <<<'JS'
const T = (v) => {
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return { $: 'NaN' };
    if (!Number.isFinite(v)) return { $: v > 0 ? 'Infinity' : '-Infinity' };
    return Object.is(v, -0) ? { $: '-0' } : v;
  }
  if (v === undefined || v === null || typeof v === 'string' || typeof v === 'boolean') return v ?? null;
  if (Array.isArray(v)) return Array.from(v, T);
  return { o: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, T(x)])) };
};
const out = [];
const run = (f) => { try { out.push(T(f())); } catch (e) { out.push({ $err: e.name }); } };
JS;
$js      = $prelude . "\n" . implode( "\n", array_map( fn ( $c ) => "run(() => ({$c[0]}));", $cases ) ) . "\nprocess.stdout.write(JSON.stringify(out));\n";
$file    = tempnam( sys_get_temp_dir(), 'spacepress-parity-' ) . '.js';
file_put_contents( $file, $js );
$raw = shell_exec( 'TZ=UTC ' . escapeshellarg( $node ) . ' ' . escapeshellarg( $file ) . ' 2>&1' );
unlink( $file );
$expected = json_decode( (string) $raw, true );
if ( ! is_array( $expected ) || count( $expected ) !== count( $cases ) ) {
	fwrite( STDERR, "node did not produce one result per case:\n$raw\n" );
	exit( 2 );
}

// ---------------------------------------------------------------- compare

/** Typed comparison of a PHP value against a tagged JS value. Returns null when equal, else a reason. */
function mismatch( mixed $actual, mixed $exp, string $path = '' ): ?string {
	if ( $actual === Js::undefined() ) {
		$actual = null; }
	if ( $actual instanceof JsObject || $actual instanceof JsArray ) {
		$actual = \SpacePress\Seam::container( $actual ); }
	$show = fn ( $v ) => is_float( $v ) ? sprintf( '%.17g', $v ) : var_export( $v, true );
	if ( is_array( $exp ) && isset( $exp['$'] ) ) {
		$special = array(
			'NaN'       => NAN,
			'Infinity'  => INF,
			'-Infinity' => -INF,
			'-0'        => -0.0,
		)[ $exp['$'] ];
		$ok      = is_float( $actual ) && ( is_nan( $special ) ? is_nan( $actual ) : ( $actual === $special && ( fdiv( 1, $actual ) < 0 ) === ( fdiv( 1, $special ) < 0 ) ) );

		return $ok ? null : "$path: expected {$exp['$']}, got " . $show( $actual );
	}
	if ( is_int( $exp ) || is_float( $exp ) ) {
		$ok = ( is_int( $actual ) || is_float( $actual ) ) && (float) $actual === (float) $exp
			&& ! ( is_float( $actual ) && 0.0 === $actual && fdiv( 1, $actual ) < 0 );

		return $ok ? null : "$path: expected " . $show( $exp ) . ', got ' . $show( $actual );
	}
	if ( is_array( $exp ) && isset( $exp['o'] ) && count( $exp ) === 1 && is_array( $exp['o'] ) ) {
		if ( ! is_array( $actual ) || ( array() !== $actual && array_is_list( $actual ) && array() !== $exp['o'] ) ) {
			return "$path: expected object, got " . json_encode( $actual );
		}
		if ( array_map( 'strval', array_keys( $actual ) ) !== array_map( 'strval', array_keys( $exp['o'] ) ) ) {
			return "$path: keys differ: " . json_encode( array_keys( $actual ) ) . ' vs ' . json_encode( array_keys( $exp['o'] ) );
		}
		foreach ( $exp['o'] as $k => $v ) {
			if ( ( $r = mismatch( $actual[ $k ], $v, "$path.$k" ) ) !== null ) {
				return $r;
			}
		}

		return null;
	}
	if ( is_array( $exp ) && array_is_list( $exp ) ) {
		if ( ! is_array( $actual ) || ! array_is_list( $actual ) || count( $actual ) !== count( $exp ) ) {
			return "$path: expected " . json_encode( $exp, JSON_UNESCAPED_UNICODE ) . ', got ' . json_encode( $actual, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR );
		}
		foreach ( $exp as $i => $v ) {
			if ( ( $r = mismatch( $actual[ $i ], $v, "{$path}[$i]" ) ) !== null ) {
				return $r;
			}
		}

		return null;
	}

	return $actual === $exp ? null : "$path: expected " . $show( $exp ) . ', got ' . $show( $actual );
}

// UTF-16 subset restrictions complement the dense-array restrictions above.
$deviations = array_merge(
	$deviations,
	array(
		// A lone surrogate can't live in a UTF-8 string; any stand-in would merge distinct JS values.
		array( 'inserting inside a surrogate pair throws', fn () => array( Js::replaceAll( '🙂', '', '-' ), Js::replace( '🙂', Js::re( '(?:)', 'g' ), '-' ) ), array( '$err' => 'RangeError' ) ),
		array( '$` inside a surrogate pair throws', fn () => Js::replaceAll( '🙂', '', '$`' ), array( '$err' => 'RangeError' ) ),
		array( 'global dots cannot combine code-point matches with UTF-16 offsets', fn () => Js::replace( 'a🙂b', Js::re( '.?.', 'g' ), fn ( $m, $at ) => (string) $at ), array( '$err' => 'RangeError' ) ),
		array( 'complemented shorthands need Unicode mode on astral text', fn () => Js::strMatch( 'a🙂b', Js::re( '\\S?\\S', 'g' ) ), array( '$err' => 'RangeError' ) ),
		array( 'lookarounds on astral text need Unicode mode', fn () => Js::strMatch( '🙂', Js::re( '(?=.)', 'g' ) ), array( '$err' => 'RangeError' ) ),
		array( 'classes cannot fabricate an in-pair empty match', fn () => Js::strMatch( 'a🙂a', Js::re( '\B[^\uFDD0]?', 'g' ) ), array( '$err' => 'RangeError' ) ),
		array( 'surrogate escapes cannot fabricate an in-pair empty match', fn () => Js::strMatch( 'a🙂a', Js::re( '\B\uDE00?', 'g' ) ), array( '$err' => 'SyntaxError' ) ),
		array( 'astral literals need Unicode mode for shared interior probes', fn () => Js::strMatch( '🙂🙂', Js::re( '.🙂|', 'g' ) ), array( '$err' => 'SyntaxError' ) ),
		array( 'escaped astral literals need Unicode mode for shared interior probes', fn () => Js::strMatch( '🙂🙂', Js::re( '.\\uD83D\\uDE42|', 'g' ) ), array( '$err' => 'SyntaxError' ) ),
		array( 'charAt splitting a pair throws', fn () => Js::charAt( 'a🙂', 1 ), array( '$err' => 'RangeError' ) ),
		array( 'non-Unicode RegExp split on astral text is refused', fn () => Js::split( '😀', Js::re( '(?:)', '' ) ), array( '$err' => 'RangeError' ) ),
		array( 'Unicode malformed regex braces are refused', fn () => Js::re( 'a{,2}', 'u' ), array( '$err' => 'SyntaxError' ) ),
		array( 'Unicode unmatched regex braces are refused', fn () => Js::re( 'a}', 'u' ), array( '$err' => 'SyntaxError' ) ),
		array( 'possessive RegExp quantifiers are refused', fn () => Js::re( 'a++a', 'g' ), array( '$err' => 'SyntaxError' ) ),
		array( 'Unicode class identity escapes are refused', fn () => Js::re( '[\\k<a>]', 'u' ), array( '$err' => 'SyntaxError' ) ),
		array( 'class shorthand beside a range is refused', fn () => Js::re( '[\\w-a]', '' )->test( '-' ), array( '$err' => 'SyntaxError' ) ),
		array( 'class range before a shorthand is refused', fn () => Js::re( '[a-\\d]', '' )->test( '`' ), array( '$err' => 'SyntaxError' ) ),
		array( 'nullable repeated noncapturing groups are refused', fn () => Js::replace( 'b', Js::re( '(?:a*|b)*', '' ), 'X' ), array( '$err' => 'SyntaxError' ) ),
		array( 'nullable optional noncapturing groups are refused', fn () => Js::replace( 'b', Js::re( '(?:a*|b)?', '' ), 'X' ), array( '$err' => 'SyntaxError' ) ),
		array( 'ownership of unsupported namespace constants is refused', fn () => Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( Js::dynamicNamespace( 'Math' ), 'NO_SUCH_CONST' ) ) ), array( '$err' => 'TypeError' ) ),
		array( 'unsupported namespace constants are refused', fn () => Js::dynamicGet( Js::dynamicNamespace( 'Math' ), 'NO_SUCH_CONST' ), array( '$err' => 'TypeError' ) ),
		array( 'unsupported namespace method values are refused', fn () => Js::dynamicGet( Js::dynamicNamespace( 'Math' ), 'fround' ), array( '$err' => 'TypeError' ) ),
		array(
			'Error options are checked after message conversion',
			function () {
				$options = new JsObject();
				$message = new JsObject(
					array(
						'toString' => static function () use ( $options ) {
							$options->p['cause'] = 7;
							return 'x';
						},
					)
				);
				return Js::dynamicConstruct( 'Error', new JsArray( array( $message, $options ) ) ); },
			array( '$err' => 'TypeError' ),
		),
		array( 'lone surrogate classes are refused', fn () => Js::re( '[\\uD800]', '' )->test( '?' ), array( '$err' => 'SyntaxError' ) ),
		array( 'negated lone surrogate classes are refused', fn () => Js::re( '[^\\uD800]', 'u' )->test( '?' ), array( '$err' => 'SyntaxError' ) ),
		array( 'non-Unicode escaped astral quantifiers are refused on ASCII input', fn () => Js::re( '\\uD83D\\uDE42?', '' )->test( 'a' ), array( '$err' => 'SyntaxError' ) ),
		array( 'non-Unicode astral quantifiers are refused on ASCII input', fn () => Js::re( '🙂?', '' )->test( 'a' ), array( '$err' => 'SyntaxError' ) ),
		array( 'non-Unicode surrogate class ranges are refused on BMP input', fn () => Js::re( '[a-\\uD83D\\uDE42]', '' )->test( '' ), array( '$err' => 'SyntaxError' ) ),
		array( 'Unicode trailing escapes are refused', fn () => Js::re( '\\', 'u' ), array( '$err' => 'SyntaxError' ) ),
		array( 'legacy trailing escapes are refused', fn () => Js::re( '\\', '' ), array( '$err' => 'SyntaxError' ) ),
		array( 'invalid Unicode hex escapes are refused', fn () => Js::re( '\\x', 'u' ), array( '$err' => 'SyntaxError' ) ),
		array( 'invalid Unicode escapes are refused', fn () => Js::re( '\\u', 'u' ), array( '$err' => 'SyntaxError' ) ),
		array( 'invalid Unicode identity escapes are refused', fn () => Js::re( '\\q', 'u' ), array( '$err' => 'SyntaxError' ) ),
		array( 'capturing lookbehind is refused', fn () => Js::re( '(?<=([ab]{1,2})([bc]{1,2}))$', '' ), array( '$err' => 'SyntaxError' ) ),
		array( 'custom toJSON callbacks are refused', fn () => Js::jsonStringify( new JsObject( array( 'toJSON' => static fn () => 42 ) ) ), array( '$err' => 'TypeError' ) ),
		array( 'array prototype writes are refused', fn () => Js::dynamicSet( new JsArray(), '__proto__', 1 ), array( '$err' => 'TypeError' ) ),
		array( 'arguments prototype writes are refused', fn () => Js::dynamicSet( Js::arguments( array() ), '__proto__', 1 ), array( '$err' => 'TypeError' ) ),
		array( 'prototype writes are refused by the shared setter', fn () => Js::set( new JsObject(), '__proto__', 1 ), array( '$err' => 'TypeError' ) ),
		array( 'invalid Date strings return NaN', fn () => array( is_nan( (float) Js::date( 'nope' ) ), is_nan( (float) Js::date( new JsArray() ) ), is_nan( (float) Js::date( new JsObject( array( 'x' => 1 ) ) ) ), is_nan( (float) Js::date( '020T00:00:00Z' ) ), is_nan( (float) Js::date( '2000-01-01 24:00:00.0001Z' ) ) ), array( true, true, true, true, true ) ),
		array( 'non-ASCII ignore-case regexes and Unicode property escapes work via PCRE2', fn () => array( Js::re( 'café', 'i' )->test( 'CAFÉ' ), Js::re( 'É', 'iu' )->test( 'é' ), Js::re( '\\u00e9', 'iu' )->test( 'É' ), Js::re( '\\p{L}+', 'u' )->test( 'İstanbul' ), Js::re( '\\p{Letter}+', 'u' )->test( 'Ωμέγα' ), Js::re( '\\p{Script=Greek}+', 'u' )->test( 'αβγ' ), Js::re( '\\P{ASCII}', 'u' )->test( 'é' ), Js::re( '[\\p{Lu}\\p{Nd}]', 'u' )->test( 'É' ), Js::re( '\\p{Assigned}', 'u' )->test( 'A' ) ), array( true, true, true, true, true, true, true, true, true ) ),
		array( 'lowercase or malformed Unicode script property names are refused', fn () => Js::re( '\\p{sc=latin}', 'u' ), array( '$err' => 'SyntaxError' ) ),
		array( 'Math libm functions and guards work on floats and special values', fn () => array( round( (float) Js::mathTranscendental( 'log', M_E ), 10 ), round( (float) Js::mathTranscendental( 'exp', 1 ), 10 ), round( (float) Js::pow( 45.29, -1 ), 10 ), round( (float) Js::mathTranscendental( 'sin', M_PI_2 ), 10 ), round( (float) Js::mathTranscendental( 'cos', M_PI ), 10 ), round( (float) Js::mathTranscendental( 'cbrt', -27 ), 10 ), round( (float) Js::mathTranscendental( 'log2', 1024 ), 10 ), round( (float) Js::mathTranscendental( 'log10', 1000 ), 10 ), Js::hypot( 3, 4 ), Js::hypot( NAN, INF ), Js::imul( 0xffffffff, 5 ), Js::clz32( 1 ), Js::clz32( 0 ), is_nan( (float) Js::mathTranscendental( 'acos', 2 ) ), is_nan( (float) Js::mathTranscendental( 'sin', INF ) ) ), array( 1.0, round( M_E, 10 ), round( 1 / 45.29, 10 ), 1.0, -1.0, -3.0, 10.0, 3.0, 5.0, INF, -5, 31, 32, true, true ) ),
		array( 'Date calendar getters, setters, UTC, parse, and formatters work', function () {
			$d = new \SpacePress\JsDate( \SpacePress\JsDate::utc( 2024, 1, 29, 14, 30, 45, 123 ) );
			$before = array( $d->getUTCFullYear(), $d->getUTCMonth(), $d->getUTCDate(), $d->getUTCDay(), $d->getUTCHours(), $d->getUTCMinutes(), $d->getUTCSeconds(), $d->getUTCMilliseconds(), $d->toUTCString(), $d->toDateString(), $d->getTimezoneOffset() );
			$d->setUTCMonth( 2, 1 );
			$d->setUTCHours( 9, 15, 0, 500 );
			$parsed = \SpacePress\JsDate::parse( $d->toUTCString() );
			return array( $before, $d->toISOString(), $parsed );
		}, array( array( 2024, 1, 29, 4, 14, 30, 45, 123, 'Thu, 29 Feb 2024 14:30:45 GMT', 'Thu Feb 29 2024', 0 ), '2024-03-01T09:15:00.500Z', 1709284500000 ) ),
		array( 'Intl formatters, collator, plural rules, and toLocaleString work via ext-intl', function () {
			$dtf = \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'timeZone' => 'UTC', 'year' => 'numeric', 'month' => 'long', 'day' => 'numeric' ) ) );
			$dtf_frac = \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'timeZone' => 'UTC', 'hour' => 'numeric', 'minute' => '2-digit', 'second' => '2-digit', 'fractionalSecondDigits' => 3 ) ) );
			$nf  = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'style' => 'currency', 'currency' => 'USD' ) ) );
			$nf_round = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'style' => 'currency', 'currency' => 'USD', 'minimumFractionDigits' => 0, 'maximumFractionDigits' => 0 ) ) );
			$nf_ext = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US-u-nu-arab', new JsObject( array() ) );
			$nf_inf = array_map( static fn ( $o ) => $o->p, $nf->formatToParts( -INF )->a );
			$col = \SpacePress\JsIntl::construct( 'Collator', 'en', new JsObject( array( 'numeric' => true ) ) );
			$pr  = \SpacePress\JsIntl::construct( 'PluralRules', 'en', new JsObject( array( 'type' => 'ordinal' ) ) );
			return array(
				$dtf->format( new \SpacePress\JsDate( 1704067200000 ) ),
				str_contains( $dtf_frac->format( new \SpacePress\JsDate( 123 ) ), '12:00:00.123' ),
				$nf->format( 1234.5 ),
				$nf_round->format( 1234.5 ),
				$nf_ext->resolvedOptions()->p['locale'],
				$nf_inf,
				$col->compare( 'file2', 'file10' ),
				array( $pr->select( 1 ), $pr->select( 2 ), $pr->select( 3 ), $pr->select( 4 ), $pr->select( 11 ), $pr->select( 21 ) ),
				Js::toLocaleString( 1234567.89, 'en-US' ),
			);
		}, array( 'January 1, 2024', true, '$1,234.50', '$1,235', 'en-US-u-nu-arab', array( array( 'type' => 'minusSign', 'value' => '-' ), array( 'type' => 'infinity', 'value' => "\u{221E}" ) ), -1, array( 'one', 'two', 'few', 'other', 'other', 'one' ), '1,234,567.89' ) ),
		array( 'Intl supportedLocalesOf rejects null options with TypeError', fn () => \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', 'en', null ), array( '$err' => 'TypeError' ) ),
		array( 'Intl DateTimeFormat validates and formats flexible day periods', function () {
			$formatter = \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'timeZone' => 'UTC', 'hour' => 'numeric', 'dayPeriod' => 'long' ) ) );
			return array( $formatter->format( 32400000 ), $formatter->resolvedOptions()->p['dayPeriod'] );
		}, array( '9 in the morning', 'long' ) ),
		array( 'Intl DateTimeFormat rejects an invalid format matcher', fn () => \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'formatMatcher' => 'bad' ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl DateTimeFormat validates hourCycle even with a date style', fn () => \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'dateStyle' => 'short', 'hourCycle' => 'bad' ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl DateTimeFormat rejects malformed calendar identifiers', fn () => \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'calendar' => '!' ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl DateTimeFormat falls back from unsupported calendars', function () {
			$unknown = \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'calendar' => 'unknown' ) ) );
			$valid   = \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'calendar' => 'buddhist' ) ) );
			return array( $unknown->resolvedOptions()->p['calendar'], $valid->resolvedOptions()->p['calendar'] );
		}, array( 'gregory', 'buddhist' ) ),
		array( 'Intl Collator rejects malformed collation identifiers', fn () => \SpacePress\JsIntl::construct( 'Collator', 'en', new JsObject( array( 'collation' => '!' ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl Collator falls back from unsupported collations', function () {
			$unknown = \SpacePress\JsIntl::construct( 'Collator', 'en', new JsObject( array( 'collation' => 'unknown' ) ) );
			$valid   = \SpacePress\JsIntl::construct( 'Collator', 'en', new JsObject( array( 'collation' => 'emoji' ) ) );
			return array( $unknown->resolvedOptions()->p['collation'], $valid->resolvedOptions()->p['collation'] );
		}, array( 'default', 'emoji' ) ),
		array( 'Intl supportedLocalesOf filters unsupported tags, canonicalizes aliases, and rejects malformed tags', function () {
			$filtered = \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', new JsArray( array( 'zz-ZZ', 'fr' ) ), new JsObject( array( 'localeMatcher' => 'lookup' ) ) )->a;
			$dedup    = \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', new JsArray( array( 'iw-IL', 'he-IL' ) ) )->a;
			$resolved = \SpacePress\JsIntl::construct( 'NumberFormat', new JsArray( array( 'zz-ZZ', 'fr' ) ), new JsObject( array( 'localeMatcher' => 'lookup' ) ) )->resolvedOptions()->p['locale'];
			return array( $filtered, $dedup, $resolved );
		}, array( array( 'fr' ), array( 'he-IL' ), 'fr' ) ),
		array( 'Intl accepts array-like locale lists and converts object entries', function () {
			$locales = new JsObject( array( 'length' => 3, 1 => new JsObject( array( 'toString' => static fn () => 'FR' ) ), 2 => 'fr' ) );
			return \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', $locales )->a;
		}, array( 'fr' ) ),
		array( 'Intl skips gaps in sparse locale lists and observes additions during conversion', function () {
			$locales       = new JsObject( array( 'length' => 1000000000000, 900000000000 => 'fr', '02' => 'en', 1000000000000 => null ) );
			$locales->p[1] = new JsObject( array( 'toString' => static function () use ( $locales ) {
				$locales->p[2] = 'nl';
				return 'de';
			} ) );
			return \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', $locales )->a;
		}, array( 'de', 'nl', 'fr' ) ),
		array( 'Intl reads options after converting the locale list', function () {
			$options = new JsObject( array( 'useGrouping' => false ) );
			$tag     = new JsObject( array( 'toString' => static function () use ( $options ) {
				$options->p['useGrouping'] = 'always';
				return 'en';
			} ) );
			return \SpacePress\JsIntl::construct( 'NumberFormat', new JsArray( array( $tag ) ), $options )->format( 12345 );
		}, '12,345' ),
		array( 'Intl reads sparse arguments beyond array-index range', function () {
			$locales = Js::arguments( array( 'fr' ) );
			Js::dynamicSet( $locales, 'length', 4294967297 );
			Js::dynamicSet( $locales, 4294967296, 'de' );
			return \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', $locales )->a;
		}, array( 'fr', 'de' ) ),
		array( 'Intl BigInt respects locale grouping thresholds', fn () => \SpacePress\JsIntl::construct( 'NumberFormat', 'es-ES' )->format( \SpacePress\JsBigInt::of( '1234' ) ), '1234' ),
		array( 'Intl uses the numbering system digits for exact BigInts and parts', function () {
			$formatter = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-u-nu-hanidec' );
			$parts     = $formatter->formatToParts( 1234 )->a;
			return array( $formatter->format( \SpacePress\JsBigInt::of( '12345678901234567890' ) ), array_map( static fn ( $part ) => $part->p['type'], $parts ) );
		}, array( '一二,三四五,六七八,九〇一,二三四,五六七,八九〇', array( 'integer', 'group', 'integer' ) ) ),
		array( 'Intl rejects explicit null in locale lists', fn () => \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', new JsArray( array( null ) ) ), array( '$err' => 'TypeError' ) ),
		array( 'Intl NumberFormat rejects null notation', fn () => \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'notation' => null ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl NumberFormat validates and applies rounding modes', function () {
			$formatter = \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'maximumFractionDigits' => 0, 'roundingMode' => 'ceil' ) ) );
			return array( $formatter->format( 1.1 ), $formatter->format( -1.1 ), $formatter->resolvedOptions()->p['roundingMode'] );
		}, array( '2', '-1', 'ceil' ) ),
		array( 'Intl NumberFormat rejects invalid rounding modes', fn () => \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'roundingMode' => 'bad' ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl NumberFormat validates and applies rounding increments', function () {
			$formatter = \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'minimumFractionDigits' => 2, 'maximumFractionDigits' => 2, 'roundingIncrement' => 5 ) ) );
			return array( $formatter->format( 1.22 ), $formatter->format( 1.23 ), $formatter->resolvedOptions()->p['roundingIncrement'] );
		}, array( '1.20', '1.25', 5 ) ),
		array( 'Intl NumberFormat rejects unsupported rounding increments', fn () => \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'roundingIncrement' => 3 ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl NumberFormat validates and strips integer trailing zeroes', function () {
			$formatter = \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'minimumFractionDigits' => 2, 'trailingZeroDisplay' => 'stripIfInteger' ) ) );
			return array( $formatter->format( 1 ), $formatter->format( 1.2 ), $formatter->resolvedOptions()->p['trailingZeroDisplay'] );
		}, array( '1', '1.20', 'stripIfInteger' ) ),
		array( 'Intl NumberFormat rejects invalid trailing zero displays', fn () => \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'trailingZeroDisplay' => 'bad' ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl NumberFormat rejects invalid currency even with decimal style', fn () => \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'currency' => 'X!' ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl NumberFormat rejects an invalid unit display with decimal style', fn () => \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'unitDisplay' => null ) ) ), array( '$err' => 'RangeError' ) ),
		array( 'Intl NumberFormat min2 grouping applies to numbers and BigInts', function () {
			$formatter = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'useGrouping' => 'min2' ) ) );
			return array( $formatter->resolvedOptions()->p['useGrouping'], $formatter->format( 1234 ), $formatter->format( \SpacePress\JsBigInt::of( '12345' ) ) );
		}, array( 'min2', '1234', '12,345' ) ),
		array( 'Intl NumberFormat honors high and explicit null fraction-digit limits', function () {
			$high  = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'minimumFractionDigits' => 21 ) ) );
			$whole = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'maximumFractionDigits' => null ) ) );
			return array( $high->format( 1.25 ), $whole->format( 1.25 ) );
		}, array( '1.25' . str_repeat( '0', 19 ), '1' ) ),
		array( 'Intl NumberFormat derives precision from the style before applying notation', function () {
			$decimal = \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'notation' => 'scientific' ) ) );
			$percent = \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'notation' => 'engineering', 'style' => 'percent' ) ) );
			$compact = \SpacePress\JsIntl::construct( 'NumberFormat', 'en', new JsObject( array( 'notation' => 'compact' ) ) )->resolvedOptions()->p;
			return array( $decimal->format( 12345 ), $percent->format( 12345 ), $compact['maximumFractionDigits'], $compact['maximumSignificantDigits'] ?? null );
		}, array( '1.235E4', '1E6%', 0, 2 ) ),
		array( 'Intl NumberFormat falls back for unsupported numbering systems', function () {
			$formatter = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US-u-nu-unknown' );
			$resolved  = $formatter->resolvedOptions()->p;
			return array( $resolved['locale'], $resolved['numberingSystem'], $formatter->format( 0 ) );
		}, array( 'en-US', 'latn', '0' ) ),
		array( 'Intl rejects duplicate region subtags in locale tags', fn () => \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', 'en-US-GB' ), array( '$err' => 'RangeError' ) ),
		array( 'Intl rejects incomplete Unicode extension subtags', fn () => \SpacePress\JsIntl::supported_locales_of( 'NumberFormat', 'en-u' ), array( '$err' => 'RangeError' ) ),
		array( 'Intl DateTimeFormat.formatToParts, calendar, numberingSystem override, PluralRules digits, Collator search, unit/compact, NumberFormat.formatToParts, call_method null, and BigInt precision work', function () {
			$dt       = new \SpacePress\JsDate( 1704067200000 );
			$dtf      = \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'timeZone' => 'UTC', 'year' => 'numeric', 'month' => 'long', 'day' => 'numeric' ) ) );
			$dt_parts = array_map( static fn ( $o ) => $o->p, $dtf->formatToParts( $dt )->a );
			$dt_join  = implode( '', array_column( $dt_parts, 'value' ) );
			$dtf_bud  = \SpacePress\JsIntl::construct( 'DateTimeFormat', 'en-US', new JsObject( array( 'calendar' => 'buddhist', 'year' => 'numeric', 'timeZone' => 'UTC' ) ) );
			$nf_latn  = \SpacePress\JsIntl::construct( 'NumberFormat', 'ar-EG-u-nu-arab', new JsObject( array( 'numberingSystem' => 'latn' ) ) );
			$dtf_latn = \SpacePress\JsIntl::construct( 'DateTimeFormat', 'ar-EG-u-nu-arab', new JsObject( array( 'numberingSystem' => 'latn', 'year' => 'numeric', 'timeZone' => 'UTC' ) ) );
			$pr_def   = \SpacePress\JsIntl::construct( 'PluralRules', 'en', new JsObject( array() ) );
			$pr_frac  = \SpacePress\JsIntl::construct( 'PluralRules', 'en', new JsObject( array( 'minimumFractionDigits' => 1 ) ) );
			$nf_unit  = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'style' => 'unit', 'unit' => 'meter', 'unitDisplay' => 'long' ) ) );
			$nf_ja    = \SpacePress\JsIntl::construct( 'NumberFormat', 'ja-JP', new JsObject( array( 'notation' => 'compact' ) ) );
			$nf_usd   = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'style' => 'currency', 'currency' => 'USD' ) ) );
			$usd_pts  = array_map( static fn ( $o ) => $o->p, $nf_usd->formatToParts( 12.5 )->a );
			$nf_pct   = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array( 'style' => 'percent' ) ) );
			$pct_pts  = array_map( static fn ( $o ) => $o->p, $nf_pct->formatToParts( 0.25 )->a );
			$col_sort = \SpacePress\JsIntl::construct( 'Collator', 'de-DE', new JsObject( array( 'usage' => 'sort', 'sensitivity' => 'base' ) ) );
			$col_srch = \SpacePress\JsIntl::construct( 'Collator', 'de-DE', new JsObject( array( 'usage' => 'search', 'sensitivity' => 'base' ) ) );
			$nf_plain = \SpacePress\JsIntl::construct( 'NumberFormat', 'en-US', new JsObject( array() ) );
			$b1       = \SpacePress\JsBigInt::literal( '9007199254740992' );
			$b2       = \SpacePress\JsBigInt::literal( '9007199254740993' );
			return array(
				$dt_join === $dtf->format( $dt ),
				$dt_parts[0],
				$dt_parts[4],
				str_contains( $dtf_bud->format( $dt ), '2567' ),
				$nf_latn->format( 1234.5 ),
				$dtf_latn->format( $dt ),
				array( $pr_def->select( 1 ), $pr_frac->select( 1 ) ),
				array( $nf_unit->format( 1 ), $nf_unit->format( 2 ) ),
				$nf_ja->format( 10000 ),
				$usd_pts,
				$pct_pts,
				array( $col_sort->compare( 'ae', 'ä' ) !== 0, $col_srch->compare( 'ae', 'ä' ) === 0 ),
				$nf_plain->call_method( 'format', array( null ) ),
				array( $nf_plain->format( $b1 ), $nf_plain->format( $b2 ), Js::toLocaleString( $b2, 'en-US' ) ),
			);
		}, array(
			true,
			array( 'type' => 'month', 'value' => 'January' ),
			array( 'type' => 'year', 'value' => '2024' ),
			true,
			'1,234.5',
			'2024',
			array( 'one', 'other' ),
			array( '1 meter', '2 meters' ),
			'1万',
			array(
				array( 'type' => 'currency', 'value' => '$' ),
				array( 'type' => 'integer', 'value' => '12' ),
				array( 'type' => 'decimal', 'value' => '.' ),
				array( 'type' => 'fraction', 'value' => '50' ),
			),
			array(
				array( 'type' => 'integer', 'value' => '25' ),
				array( 'type' => 'percentSign', 'value' => '%' ),
			),
			array( true, true ),
			'0',
			array( '9,007,199,254,740,992', '9,007,199,254,740,993', '9,007,199,254,740,993' ),
		) ),
		array( 'Unicode property escapes with the i flag are refused while u alone stays case-sensitive', function () {
			$u_only = array( Js::re( '\\p{Lu}', 'u' )->test( 'a' ), Js::re( '\\p{Lu}', 'u' )->test( 'A' ) );
			$iu_err = null;
			try {
				Js::re( '\\p{Lu}', 'iu' );
			} catch ( JsError $e ) {
				$iu_err = $e->jsName;
			}
			$neg_iu = null;
			try {
				Js::re( '\\P{Ll}', 'iu' );
			} catch ( JsError $e ) {
				$neg_iu = $e->jsName;
			}
			return array( $u_only, $iu_err, $neg_iu );
		}, array( array( false, true ), 'RangeError', 'RangeError' ) ),
		array( 'Unicode property escapes cannot be range endpoints while leading/trailing hyphens remain valid', function () {
			$left_err = null;
			try {
				Js::re( '[\\p{L}-0]', 'u' );
			} catch ( JsError $e ) {
				$left_err = $e->jsName;
			}
			$right_err = null;
			try {
				Js::re( '[0-\\p{L}]', 'u' );
			} catch ( JsError $e ) {
				$right_err = $e->jsName;
			}
			return array(
				$left_err,
				$right_err,
				Js::re( '[-\\p{L}]', 'u' )->test( '-' ),
				Js::re( '[\\p{L}-]', 'u' )->test( '-' ),
			);
		}, array( 'SyntaxError', 'SyntaxError', true, true ) ),
		array( 'loose function comparison requiring source text is refused', fn () => Js::looseEq( static fn () => 1, '()=>1' ), array( '$err' => 'TypeError' ) ),
		array( 'function string conversion is refused', fn () => Js::str( static fn () => 1 ), array( '$err' => 'TypeError' ) ),
		array( 'function metadata reads are refused', fn () => Js::dynamicGet( static fn () => 1, 'length' ), array( '$err' => 'TypeError' ) ),
		array( 'function own properties are refused', fn () => Js::dynamicStaticCall( 'Object', 'hasOwn', new JsArray( array( static fn () => 1, 'length' ) ) ), array( '$err' => 'TypeError' ) ),
		array( 'repeated captures are refused', fn () => Js::re( '(a(b)?)+', '' ), array( '$err' => 'SyntaxError' ) ),
		array( 'astral regex quantifiers need Unicode mode', fn () => Js::re( '^😀+$', '' )->test( '😀😀' ), array( '$err' => 'SyntaxError' ) ),
		array( 'slice ending inside a pair throws', fn () => Js::slice( 'a🙂b', 0, 2 ), array( '$err' => 'RangeError' ) ),
		array( 'slice starting inside a pair throws', fn () => Js::slice( 'a🙂b', 2 ), array( '$err' => 'RangeError' ) ),
		array( 'split("") on a pair throws', fn () => Js::split( 'a🙂b', '' ), array( '$err' => 'RangeError' ) ),
		array( 'split("", limit) stops before a pair past the limit', fn () => Js::split( 'a🙂b', '', 1 )->a, array( 'a' ) ),
		array( 'split("", limit) splitting a pair within the limit throws', fn () => Js::split( 'a🙂b', '', 2 ), array( '$err' => 'RangeError' ) ),
		array( 'padEnd cutting a pair throws', fn () => Js::padEnd( 'a', 2, '🙂' ), array( '$err' => 'RangeError' ) ),
		array( 'an unused JSON gap cut through a pair is fine', fn () => array( Js::jsonStringify( 1, '123456789🙂' ), Js::jsonStringify( new \SpacePress\JsArray(), '123456789🙂' ), Js::jsonStringify( new \SpacePress\JsObject(), '123456789🙂' ), Js::jsonStringify( new \SpacePress\JsObject( array( 'f' => static fn () => 1 ) ), '123456789🙂' ), Js::jsonStringify( static fn () => 1, '123456789🙂' ) ), array( '1', '[]', '{}', '{}', null ) ),
		array( 'a used JSON gap cut through a pair throws', fn () => Js::jsonStringify( new \SpacePress\JsArray( array( 1 ) ), '123456789🙂' ), array( '$err' => 'RangeError' ) ),
	)
);

$passed = 0;
$failed = 0;
foreach ( $deviations as [$label, $php, $want] ) {
	try {
		$got = $php();
	} catch ( JsError $e ) {
		$got = array( '$err' => $e->jsName );
	}
	if ( $got === $want ) {
		++$passed;
	} else {
		++$failed;
		echo "FAIL  deviation: $label\n      got " . json_encode( $got ) . "\n";
	}
}
foreach ( $cases as $i => [$jsExpr, $php] ) {
	try {
		$actual = $php();
	} catch ( JsError $e ) {
		$actual = array( '$err' => $e->jsName );
	}
	$exp    = $expected[ $i ];
	$reason = is_array( $exp ) && isset( $exp['$err'] )
		? ( $actual === $exp ? null : "expected throw {$exp['$err']}, got " . json_encode( $actual, JSON_PARTIAL_OUTPUT_ON_ERROR ) )
		: ( is_array( $actual ) && isset( $actual['$err'] ) && count( $actual ) === 1 ? "threw {$actual['$err']}" : mismatch( $actual, $exp ) );
	if ( null === $reason ) {
		++$passed;
	} else {
		++$failed;
		echo "FAIL  $jsExpr\n      $reason\n";
	}
}
echo "js_parity: $passed passed, $failed failed\n";
exit( 0 === $failed ? 0 : 1 );
