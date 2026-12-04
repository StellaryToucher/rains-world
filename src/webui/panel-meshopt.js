// The standalone loader uses native WebAssembly. GLTFLoader checks supported
// before invoking a decoder for the optional EXT_meshopt_compression extension.
export const MeshoptDecoder = { supported: false, ready: Promise.resolve() };
