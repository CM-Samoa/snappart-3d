import Module from 'manifold-3d';
import wasmBinary from '../node_modules/manifold-3d/manifold.wasm';

const ready = Module({
  wasmBinary,
  locateFile: (file) => file,
}).then((wasm) => {
  wasm.setup();
  globalThis.SnapPartWasm = wasm;
  return wasm;
});

globalThis.SnapPartManifoldReady = ready;
