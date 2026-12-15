import {readFile} from 'node:fs/promises';
const holistic = [
  'holistic.js', 'holistic.binarypb', 'holistic_solution_packed_assets.data',
  'holistic_solution_packed_assets_loader.js', 'holistic_solution_simd_wasm_bin.data',
  'holistic_solution_simd_wasm_bin.js', 'holistic_solution_simd_wasm_bin.wasm',
  'holistic_solution_wasm_bin.js', 'holistic_solution_wasm_bin.wasm', 'pose_landmark_lite.tflite', 'pose_landmark_full.tflite'
];
const onnx = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];

export const visionAssets = new Map([
  ...['vision_wasm_module_internal.js','vision_wasm_module_internal.wasm'].map(name=>
    ['/vision/wasm/'+name, 'node_modules/@mediapipe/tasks-vision/wasm/'+name]),
  ...holistic.map(name => ['/vision/holistic/' + name, 'node_modules/@mediapipe/holistic/' + name]),
  ...onnx.map(name => ['/vision/onnx/' + name, 'node_modules/onnxruntime-web/dist/' + name])
]);

// Holistic 0.5.1675471629's worker branch passes a minified key to
// Emscripten instead of majorVersion and omits the GL reference for inputs.
// Keep the unmodified script for the DOM fallback. Refuse an unknown build.
export const workerVisionPath = '/vision/holistic/holistic-worker.js';
export async function workerVisionScript() {
  const source = await readFile(visionAssets.get('/vision/holistic/holistic.js'), 'utf8');
  const key = 'ua:"undefined"!==typeof WebGL2RenderingContext?2:1';
  const assign = 'a.i.GL.makeContextCurrent(f)';
  if (!source.includes(key) || !source.includes(assign)) throw Error('Check Holistic worker compatibility.');
  return source.replace(key,'majorVersion:2').replace(assign,assign+',a.K=a.m.getContext("webgl2")');
}
