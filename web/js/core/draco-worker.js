/* Combined with the pure JavaScript decoder and draco-geometry.js by ViewAssets. */
let decoderReady;
self.onmessage = ({ data: { type, id, buffer, taskConfig } }) => {
  if (type === 'init') {
    decoderReady = new Promise((resolve, reject) => {
      DracoDecoderModule({
        type: 'js',
        onModuleLoaded: draco => resolve({ draco }),
        onAbort: reject,
      }).catch(reject);
    });
    decoderReady.then(() => self.postMessage({ type: 'ready' }),
      error => self.postMessage({ type: 'init_error', error: String(error) }));
  } else if (type === 'decode') {
    decoderReady.then(({ draco }) => {
      const decoder = new draco.Decoder();
      try {
        const geometry = decodeGeometry(draco, decoder, new Int8Array(buffer), taskConfig);
        const transfers = geometry.attributes.map(attribute => attribute.array.buffer);
        if (geometry.index) transfers.push(geometry.index.array.buffer);
        self.postMessage({ type: 'decode', id, geometry }, transfers);
      } finally {
        draco.destroy(decoder);
      }
    }).catch(error => self.postMessage({ type: 'error', id, error: String(error) }));
  }
};
