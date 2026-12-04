import { decodeGeometry, decodeAttribute, decodeIndex, getDracoDataType } from './draco-geometry.js';
import {
	BufferAttribute,
	BufferGeometry,
	Color,
	ColorManagement,
	FileLoader,
	Loader,
	LinearSRGBColorSpace,
	SRGBColorSpace,
	InterleavedBuffer,
	InterleavedBufferAttribute,
	LoaderUtils
} from 'three';

const _taskCache = new WeakMap();

// Global shared Draco Wasm pool across all DRACOLoader instances (host + scene packs).
// Prevents WebAssembly.instantiate() OOM when multiple GLB loaders run in the same page.
const _GLOBAL_MAX_WORKERS = 2;
const _IDLE_TERMINATE_MS = 8000;
const _sharedPools = new Map();
let _globalNextTaskID = 1;

function _countTotalLiveWorkers() {
	let n = 0;
	for ( const pool of _sharedPools.values() ) n += pool.workers.length;
	return n;
}

function _evictIdleWorkerFromOtherPools( keepPool ) {
	for ( const pool of _sharedPools.values() ) {
		if ( pool === keepPool ) continue;
		for ( let i = pool.workers.length - 1; i >= 0; i -- ) {
			const w = pool.workers[ i ];
			if ( w._activeCount === 0 ) {
				pool.workers.splice( i, 1 );
				try { w.terminate(); } catch { /* ignore */ }
				return true;
			}
		}
	}
	return false;
}

function _schedulePoolIdleCleanup( pool, delayMs = _IDLE_TERMINATE_MS ) {
	if ( pool.activeTasks > 0 || pool.workers.length === 0 ) return;
	if ( pool.idleTimer ) clearTimeout( pool.idleTimer );
	pool.idleTimer = setTimeout( () => {
		pool.idleTimer = null;
		if ( pool.activeTasks > 0 ) return;
		while ( pool.workers.length > 0 ) {
			const w = pool.workers.pop();
			try { w.terminate(); } catch { /* ignore */ }
		}
	}, delayMs );
}

function _failAndRemoveWorker( pool, worker, err ) {
	const idx = pool.workers.indexOf( worker );
	if ( idx !== - 1 ) pool.workers.splice( idx, 1 );
	const callbacks = worker._callbacks || {};
	worker._callbacks = {};
	worker._taskCosts = {};
	worker._taskLoad = 0;
	worker._activeCount = 0;
	for ( const id of Object.keys( callbacks ) ) {
		try { callbacks[ id ].reject( err ); } catch { /* ignore */ }
	}
	try { worker.terminate(); } catch { /* ignore */ }
}

const WASM_BIN_URL = new URL( '../libs/draco/draco_decoder.wasm', import.meta.url ).toString();
const WASM_JS_URL = new URL( '../libs/draco/draco_wasm_wrapper.js', import.meta.url ).toString();
const JS_URL = new URL( '../libs/draco/draco_decoder.js', import.meta.url ).toString();

const DRACO_GLTF_CONFIG = {
	js: new URL( '../libs/draco/gltf/draco_wasm_wrapper.js', import.meta.url ).toString(),
	wasm: new URL( '../libs/draco/gltf/draco_decoder.wasm', import.meta.url ).toString(),
};

/**
 * A loader for the Draco format.
 *
 * [Draco](https://google.github.io/draco/) is an open source library for compressing
 * and decompressing 3D meshes and point clouds. Compressed geometry can be significantly smaller,
 * at the cost of additional decoding time on the client device.
 *
 * Standalone Draco files have a `.drc` extension, and contain vertex positions, normals, colors,
 * and other attributes. Draco files do not contain materials, textures, animation, or node hierarchies –
 * to use these features, embed Draco geometry inside of a glTF file. A normal glTF file can be converted
 * to a Draco-compressed glTF file using [glTF-Pipeline](https://github.com/CesiumGS/gltf-pipeline).
 * When using Draco with glTF, an instance of `DRACOLoader` will be used internally by {@link GLTFLoader}.
 *
 * It is recommended to create one DRACOLoader instance and reuse it to avoid loading and creating
 * multiple decoder instances.
 *
 * `DRACOLoader` will automatically use either the JS or the WASM decoding library, based on
 * browser capabilities.
 *
 * ```js
 * const loader = new DRACOLoader();
 * const geometry = await loader.loadAsync( 'models/draco/bunny.drc' );
 * geometry.computeVertexNormals(); // optional
 *
 * loader.dispose();
 * ```
 *
 * @augments Loader
 * @three_import import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
 */
class DRACOLoader extends Loader {

	/**
	 * Constructs a new Draco loader.
	 *
	 * @param {LoadingManager} [manager] - The loading manager.
	 */
	constructor( manager ) {

		super( manager );

		this.decoderPaths = {
			js: WASM_JS_URL,
			wasm: WASM_BIN_URL,
			dep_js: JS_URL,
		};
		this.decoderConfig = {};
		this.decoderBinary = null;
		this.decoderPending = null;

		this.workerLimit = _GLOBAL_MAX_WORKERS;
		this.workerPool = [];
		this.workerNextTaskID = 1;
		this.workerSourceURL = '';
		this._pool = null;

		this.defaultAttributeIDs = {
			position: 'POSITION',
			normal: 'NORMAL',
			color: 'COLOR',
			uv: 'TEX_COORD'
		};
		this.defaultAttributeTypes = {
			position: 'Float32Array',
			normal: 'Float32Array',
			color: 'Float32Array',
			uv: 'Float32Array'
		};

	}

	/**
	 * Provides configuration for the decoder libraries. Configuration cannot be changed after decoding begins.
	 *
	 * @param {string|{js:string, wasm:string}} path - The decoder path, or a config object with explicit URLs for each decoder file.
	 * @return {DRACOLoader} A reference to this loader.
	 */
	setDecoderPath( path ) {

		const { decoderPaths } = this;
		if ( typeof path === 'object' ) {

			decoderPaths.js = path.js;
			decoderPaths.wasm = path.wasm;
			decoderPaths.dep_js = null;

		} else {

			decoderPaths.js = LoaderUtils.resolveURL( 'draco_wasm_wrapper.js', path );
			decoderPaths.wasm = LoaderUtils.resolveURL( 'draco_decoder.wasm', path );
			decoderPaths.dep_js = LoaderUtils.resolveURL( 'draco_decoder.js', path );

		}

		return this;

	}

	/**
	 * Provides configuration for the decoder libraries. Configuration cannot be changed after decoding begins.
	 *
	 * @deprecated
	 * @param {{type:('js'|'wasm')}} config - The decoder config.
	 * @return {DRACOLoader} A reference to this loader.
	 */
	setDecoderConfig( config ) {

		console.warn( 'THREE.DRACOLoader: setDecoderConfig to has been deprecated and will be removed in r194.' );
		this.decoderConfig = config;

		return this;

	}

	/**
	 * Sets the maximum number of Web Workers to be used during decoding.
	 * A lower limit may be preferable if workers are also for other tasks in the application.
	 *
	 * @param {number} workerLimit - The worker limit.
	 * @return {DRACOLoader} A reference to this loader.
	 */
	setWorkerLimit( workerLimit ) {

		this.workerLimit = workerLimit;

		return this;

	}

	/**
	 * Starts loading from the given URL and passes the loaded Draco asset
	 * to the `onLoad()` callback.
	 *
	 * @param {string} url - The path/URL of the file to be loaded. This can also be a data URI.
	 * @param {function(BufferGeometry)} onLoad - Executed when the loading process has been finished.
	 * @param {onProgressCallback} onProgress - Executed while the loading is in progress.
	 * @param {onErrorCallback} onError - Executed when errors occur.
	 */
	load( url, onLoad, onProgress, onError ) {

		const loader = new FileLoader( this.manager );
		loader.setPriority( this.priority );
		loader.setCache( this.cache );

		loader.setPath( this.path );
		loader.setResponseType( 'arraybuffer' );
		loader.setRequestHeader( this.requestHeader );
		loader.setWithCredentials( this.withCredentials );

		loader.load( url, ( buffer ) => {

			this.parse( buffer, onLoad, onError );

		}, onProgress, onError );

	}

	/**
	 * Parses the given Draco data.
	 *
	 * @param {ArrayBuffer} buffer - The raw Draco data as an array buffer.
	 * @param {function(BufferGeometry)} onLoad - Executed when the loading/parsing process has been finished.
	 * @param {onErrorCallback} onError - Executed when errors occur.
	 */
	parse( buffer, onLoad, onError = ()=>{} ) {

		this.decodeDracoFile( buffer, onLoad, null, null, SRGBColorSpace, onError ).catch( onError );

	}

	//

	decodeDracoFile( buffer, callback, attributeIDs, attributeTypes, vertexColorSpace = LinearSRGBColorSpace, onError = () => {} ) {

		const taskConfig = {
			attributeIDs: attributeIDs || this.defaultAttributeIDs,
			attributeTypes: attributeTypes || this.defaultAttributeTypes,
			useUniqueIDs: !! attributeIDs,
			vertexColorSpace: vertexColorSpace,
		};

		return this.decodeGeometry( buffer, taskConfig ).then( callback ).catch( onError );

	}

	decodeGeometry( buffer, taskConfig ) {

		const taskKey = JSON.stringify( taskConfig );

		// Check for an existing task using this buffer. A transferred buffer cannot be transferred
		// again from this thread.
		if ( _taskCache.has( buffer ) ) {

			const cachedTask = _taskCache.get( buffer );

			if ( cachedTask.key === taskKey ) {

				return cachedTask.promise;

			} else if ( buffer.byteLength === 0 ) {

				// Technically, it would be possible to wait for the previous task to complete,
				// transfer the buffer back, and decode again with the second configuration. That
				// is complex, and I don't know of any reason to decode a Draco buffer twice in
				// different ways, so this is left unimplemented.
				throw new Error(

					'THREE.DRACOLoader: Unable to re-decode a buffer with different ' +
					'settings. Buffer has already been transferred.'

				);

			}

		}

		//

		let worker;
		let pool;
		let released = false;
		const taskID = _globalNextTaskID ++;
		const taskCost = buffer.byteLength;

		// Obtain a worker from the global shared pool and assign the decode task.
		const geometryPending = this._getWorker( taskID, taskCost )
			.then( ( handle ) => {

				pool = handle.pool;
				worker = handle.worker;

				return new Promise( ( resolve, reject ) => {

					worker._callbacks[ taskID ] = { resolve, reject };

					worker.postMessage( { type: 'decode', id: taskID, taskConfig, buffer }, [ buffer ] );

					// this.debug();

				} );

			} )
			.then( ( message ) => this._createGeometry( message.geometry ) );

		// Remove task from the task list.
		// Note: replaced '.finally()' with '.catch().then()' block - iOS 11 support (#19416)
		geometryPending
			.catch( () => true )
			.then( () => {

				if ( ! released && pool && worker && taskID ) {

					released = true;
					this._releaseTask( pool, worker, taskID );

					// this.debug();

				}

			} );

		// Cache the task result.
		_taskCache.set( buffer, {

			key: taskKey,
			promise: geometryPending

		} );

		return geometryPending;

	}

	_createGeometry( geometryData ) {

		const geometry = new BufferGeometry();

		if ( geometryData.index ) {

			geometry.setIndex( new BufferAttribute( geometryData.index.array, 1 ) );

		}

		for ( let i = 0; i < geometryData.attributes.length; i ++ ) {

			const { name, array, itemSize, stride, vertexColorSpace } = geometryData.attributes[ i ];

			let attribute;

			if ( itemSize === stride ) {

				attribute = new BufferAttribute( array, itemSize );

			} else {

				const buffer = new InterleavedBuffer( array, stride );

				attribute = new InterleavedBufferAttribute( buffer, itemSize, 0 );

			}

			if ( name === 'color' ) {

				this._assignVertexColorSpace( attribute, vertexColorSpace );

				attribute.normalized = ( array instanceof Float32Array ) === false;

			}

			geometry.setAttribute( name, attribute );

		}

		return geometry;

	}

	_assignVertexColorSpace( attribute, inputColorSpace ) {

		// While .drc files do not specify colorspace, the only 'official' tooling
		// is PLY and OBJ converters, which use sRGB. We'll assume sRGB when a .drc
		// file is passed into .load() or .parse(). GLTFLoader uses internal APIs
		// to decode geometry, and vertex colors are already Linear-sRGB in there.

		if ( inputColorSpace !== SRGBColorSpace ) return;

		const _color = new Color();

		for ( let i = 0, il = attribute.count; i < il; i ++ ) {

			_color.fromBufferAttribute( attribute, i );
			ColorManagement.colorSpaceToWorking( _color, SRGBColorSpace );
			attribute.setXYZ( i, _color.r, _color.g, _color.b );

		}

	}

	_loadLibrary( url, responseType ) {

		const loader = new FileLoader( this.manager );
		loader.setPriority( this.priority );
		loader.setCache( this.cache );
		loader.setResponseType( responseType );
		loader.setWithCredentials( this.withCredentials );

		return new Promise( ( resolve, reject ) => {

			loader.load( url, resolve, undefined, reject );

		} );

	}

	preload() {

		this._initDecoder();

		return this;

	}

	_getOrCreatePool() {

		const useJS = typeof WebAssembly !== 'object' || this.decoderConfig.type === 'js';
		const { decoderPaths } = this;
		const normUrl = ( u ) => {
			if ( ! u ) return '';
			try { return new URL( u, globalThis.location?.href || import.meta.url ).href; }
			catch { return String( u ); }
		};
		const poolKey = useJS
			? 'js|' + normUrl( decoderPaths.dep_js )
			: 'wasm|' + normUrl( decoderPaths.js ) + '|' + normUrl( decoderPaths.wasm );

		let pool = _sharedPools.get( poolKey );
		if ( ! pool ) {

			pool = {
				key: poolKey,
				useJS,
				decoderConfig: {},
				workerSourceURL: '',
				initPending: null,
				workers: [],
				activeTasks: 0,
				idleTimer: null,
			};
			_sharedPools.set( poolKey, pool );

		}

		this._pool = pool;
		this.workerPool = pool.workers;
		return pool;

	}

	_initDecoder() {

		const pool = this._getOrCreatePool();
		if ( pool.initPending ) return pool.initPending;

		const { useJS } = pool;
		const librariesPending = [];
		const { decoderPaths } = this;

		if ( useJS ) {

			if ( decoderPaths.dep_js === null ) {

				throw new Error( 'THREE.DRACOLoader: WebAssembly is required when using a custom decoder paths.' );

			}

			librariesPending.push( this._loadLibrary( decoderPaths.dep_js, 'text' ) );

		} else {

			librariesPending.push( this._loadLibrary( decoderPaths.js, 'text' ) );
			librariesPending.push( this._loadLibrary( decoderPaths.wasm, 'arraybuffer' ) );

		}

		pool.initPending = Promise.all( librariesPending )
			.then( ( libraries ) => {

				const jsContent = libraries[ 0 ];
				pool.decoderConfig = { ...this.decoderConfig };

				if ( ! useJS ) {

					pool.decoderConfig.wasmBinary = libraries[ 1 ];

				}

				const fn = DRACOWorker.toString();

				const body = [
					'/* draco decoder */',
					jsContent,
					'',
					'/* worker */',
					fn.substring( fn.indexOf( '{' ) + 1, fn.lastIndexOf( '}' ) ),
					... [ decodeGeometry, decodeAttribute, decodeIndex, getDracoDataType ].map( decode => decode.toString() )
				].join( '\n' );

				pool.workerSourceURL = URL.createObjectURL( new Blob( [ body ] ) );
				this.workerSourceURL = pool.workerSourceURL;
				return pool;

			} )
			.catch( ( err ) => {

				pool.initPending = null;
				throw err;

			} );

		this.decoderPending = pool.initPending;
		return pool.initPending;

	}

	_getWorker( taskID, taskCost ) {

		return this._initDecoder().then( ( pool ) => {

			if ( pool.idleTimer ) {

				clearTimeout( pool.idleTimer );
				pool.idleTimer = null;

			}

			const limit = Math.max( 1, Math.min( Number( this.workerLimit ) || _GLOBAL_MAX_WORKERS, _GLOBAL_MAX_WORKERS ) );
			const hasIdle = pool.workers.some( ( w ) => w._activeCount === 0 );

			if ( pool.workers.length === 0 || ( ! hasIdle && pool.workers.length < limit ) ) {

				if ( _countTotalLiveWorkers() >= _GLOBAL_MAX_WORKERS ) {

					_evictIdleWorkerFromOtherPools( pool );

				}

				if ( pool.workers.length === 0 || _countTotalLiveWorkers() < _GLOBAL_MAX_WORKERS ) {

					const worker = new Worker( pool.workerSourceURL );

					worker._callbacks = {};
					worker._taskCosts = {};
					worker._taskLoad = 0;
					worker._activeCount = 0;

					worker.postMessage( { type: 'init', decoderConfig: { ...pool.decoderConfig } } );

					worker.onmessage = function ( e ) {

						const message = e.data;

						switch ( message.type ) {

							case 'decode': {
								const cb = worker._callbacks[ message.id ];
								if ( cb ) cb.resolve( message );
								break;
							}

							case 'error': {
								const cb = worker._callbacks[ message.id ];
								if ( cb ) cb.reject( new Error( message.error || 'THREE.DRACOLoader: decode error' ) );
								break;
							}

							case 'init_error':
								_failAndRemoveWorker( pool, worker, new Error( message.error || 'THREE.DRACOLoader: worker init failed' ) );
								break;

							default:
								console.error( 'THREE.DRACOLoader: Unexpected message, "' + message.type + '"' );

						}

					};

					worker.onerror = function ( err ) {

						const msg = err?.message || 'THREE.DRACOLoader: worker error';
						_failAndRemoveWorker( pool, worker, new Error( msg ) );

					};

					worker.onmessageerror = function () {

						_failAndRemoveWorker( pool, worker, new Error( 'THREE.DRACOLoader: worker message error' ) );

					};

					pool.workers.push( worker );

				}

			}

			pool.workers.sort( function ( a, b ) {

				return a._taskLoad - b._taskLoad;

			} );

			const worker = pool.workers[ 0 ];
			worker._taskCosts[ taskID ] = taskCost;
			worker._taskLoad += taskCost;
			worker._activeCount ++;
			pool.activeTasks ++;
			return { pool, worker };

		} );

	}

	_releaseTask( pool, worker, taskID ) {

		if ( worker && worker._taskCosts && ( taskID in worker._taskCosts ) ) {

			worker._taskLoad = Math.max( 0, worker._taskLoad - worker._taskCosts[ taskID ] );
			worker._activeCount = Math.max( 0, worker._activeCount - 1 );
			delete worker._callbacks[ taskID ];
			delete worker._taskCosts[ taskID ];

		}

		if ( pool ) {

			pool.activeTasks = Math.max( 0, pool.activeTasks - 1 );
			if ( pool.activeTasks === 0 ) {

				_schedulePoolIdleCleanup( pool, _IDLE_TERMINATE_MS );

			}

		}

	}

	debug() {

		console.log( 'Task load: ', this.workerPool.map( ( worker ) => worker._taskLoad ) );

	}

	dispose() {

		// Shared pool workers are reclaimed automatically once all in-flight tasks across
		// all loaders complete, so disposing one instance never interrupts another scene pack.
		if ( this._pool && this._pool.activeTasks === 0 ) {

			_schedulePoolIdleCleanup( this._pool, _IDLE_TERMINATE_MS );

		}

		return this;

	}

}

/* WEB WORKER */

function DRACOWorker() {

	let decoderConfig;
	let decoderPending;

	onmessage = function ( e ) {

		const message = e.data;

		switch ( message.type ) {

			case 'init':
				decoderConfig = message.decoderConfig;
				decoderPending = new Promise( function ( resolve, reject ) {

					let settled = false;
					const fail = function ( err ) {
						if ( settled ) return;
						settled = true;
						reject( err instanceof Error ? err : new Error( String( err ) ) );
					};

					decoderConfig.onModuleLoaded = function ( draco ) {

						if ( settled ) return;
						settled = true;
						// Module is Promise-like. Wrap before resolving to avoid loop.
						resolve( { draco: draco } );

					};

					decoderConfig.onAbort = function ( what ) {

						fail( 'Draco Wasm aborted: ' + String( what ) );

					};

					try {

						const ret = DracoDecoderModule( decoderConfig ); // eslint-disable-line no-undef
						if ( ret && typeof ret.catch === 'function' ) ret.catch( fail );

					} catch ( err ) {

						fail( err );

					}

				} );
				decoderPending.catch( ( err ) => {

					self.postMessage( { type: 'init_error', error: String( err?.message || err ) } );

				} );
				break;

			case 'decode':
				const buffer = message.buffer;
				const taskConfig = message.taskConfig;
				decoderPending.then( ( module ) => {

					const draco = module.draco;
					const decoder = new draco.Decoder();

					try {

						const geometry = decodeGeometry( draco, decoder, new Int8Array( buffer ), taskConfig );

						const buffers = geometry.attributes.map( ( attr ) => attr.array.buffer );

						if ( geometry.index ) buffers.push( geometry.index.array.buffer );

						self.postMessage( { type: 'decode', id: message.id, geometry }, buffers );

					} catch ( error ) {

						console.error( error );

						self.postMessage( { type: 'error', id: message.id, error: error.message } );

					} finally {

						draco.destroy( decoder );

					}

				} ).catch( ( error ) => {

					self.postMessage( { type: 'error', id: message.id, error: String( error?.message || error ) } );

				} );
				break;

		}

	};

}

export { DRACOLoader, DRACO_GLTF_CONFIG };
