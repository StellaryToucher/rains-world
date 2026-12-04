import { DRACOLoader as ThreeDracoLoader } from '../../web/vendor/three/addons/loaders/DRACOLoader.js';
import DracoDecoderModule from '../../web/vendor/three/addons/libs/draco/gltf/draco_decoder.js';
import { decodeGeometry } from '../../web/vendor/three/addons/loaders/draco-geometry.js';
import { getRuntimeEnv } from '../../web/js/core/runtime-env.js';
import { viewAssetUrl } from '../../web/js/core/view-asset-url.js';

export { DRACO_GLTF_CONFIG } from '../../web/vendor/three/addons/loaders/DRACOLoader.js';

let decoderReady;
function getDecoder() {
  decoderReady ??= new Promise((resolve, reject) => {
    DracoDecoderModule({ type: 'js', onModuleLoaded: draco => resolve({ draco }), onAbort: reject }).catch(reject);
  });
  return decoderReady;
}

export function createPanelDraco(signal, { preferMainThread = false } = {}) {
  const tasks = new Map();
  let worker, ready, timeout;
  let nextId = 0, mainThread = preferMainThread;

  function stop(error) {
    mainThread = true;
    clearTimeout(timeout);
    worker?.terminate();
    worker = undefined;
    for (const task of tasks.values()) task.reject(error);
    tasks.clear();
  }
  signal.addEventListener('abort', () => stop(signal.reason), { once: true });

  function startWorker() {
    return new Promise((resolve, reject) => {
      worker = new Worker(viewAssetUrl('__draco_worker__'));
      function fail(error) {
        reject(error);
        stop(error);
      }
      timeout = setTimeout(() => fail(new Error('Draco worker startup timed out')), 5000);
      worker.onerror = event => {
        event.preventDefault();
        fail(new Error(event.message || 'Draco worker unavailable'));
      };
      worker.onmessageerror = () => fail(new Error('Invalid Draco worker response'));
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') {
          clearTimeout(timeout);
          resolve();
        } else if (data.type === 'init_error') {
          fail(new Error(data.error));
        } else {
          const task = tasks.get(data.id);
          if (!task) return;
          tasks.delete(data.id);
          if (data.type === 'decode') task.resolve(data.geometry);
          else task.reject(new Error(data.error));
        }
      };
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      try { worker.postMessage({ type: 'init', decoderConfig: { type: 'js' } }); }
      catch (error) { fail(error); }
    });
  }

  return async (buffer, taskConfig) => {
    signal.throwIfAborted();
    if (!mainThread) {
      try {
        ready ??= startWorker();
        await ready;
        signal.throwIfAborted();
        return await new Promise((resolve, reject) => {
          const id = ++nextId;
          tasks.set(id, { resolve, reject });
          // Keep the source bytes so an asynchronous worker failure can retry.
          try { worker.postMessage({ type: 'decode', id, taskConfig, buffer }); }
          catch (error) { stop(error); }
        });
      } catch (error) {
        signal.throwIfAborted();
        if (worker && !mainThread) throw error; // A decode error is not a Worker startup failure.
        stop(error);
      }
    }
    const { draco } = await getDecoder();
    signal.throwIfAborted();
    const decoder = new draco.Decoder();
    try { return decodeGeometry(draco, decoder, new Int8Array(buffer), taskConfig); }
    finally { draco.destroy(decoder); }
  };
}

export class DRACOLoader extends ThreeDracoLoader {
  #decode = getRuntimeEnv().decodeDraco;
  #tasks = new WeakMap();

  preload() { return this; }

  decodeGeometry(buffer, taskConfig) {
    const key = JSON.stringify(taskConfig);
    let cached = this.#tasks.get(buffer);
    if (cached?.key !== key) {
      const task = this.#decode(buffer, taskConfig).then(data => this._createGeometry(data));
      cached = { key, task };
      this.#tasks.set(buffer, cached);
    }
    return cached.task;
  }
}
