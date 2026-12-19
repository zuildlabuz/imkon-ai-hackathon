// Match the single-threaded SIMD WebAssembly ABI and weights to one release.
export const revision='fcb04d3b46fde69a6f73461a75567f94d613f0f9';
export const base='/tinyasr/'+revision.slice(0,12)+'/';
export const weights=['uz-1.bin','uz-2.bin'];
export const vad='silero.bin';
export const runtime='tinyasr.wasm';
export const relaxed='tinyasr-relaxed.wasm';
