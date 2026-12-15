import {mkdir,readFile,writeFile,copyFile,cp} from 'node:fs/promises';
await mkdir('dist/client/vision/wasm',{recursive:true});await cp('node_modules/@mediapipe/tasks-vision/wasm','dist/client/vision/wasm',{recursive:true});
await mkdir('dist/client/vision/holistic',{recursive:true});
for(const file of ['holistic.js','holistic.binarypb','holistic_solution_packed_assets.data','holistic_solution_packed_assets_loader.js','holistic_solution_simd_wasm_bin.data','holistic_solution_simd_wasm_bin.js','holistic_solution_simd_wasm_bin.wasm','holistic_solution_wasm_bin.js','holistic_solution_wasm_bin.wasm','pose_landmark_lite.tflite'])await copyFile('node_modules/@mediapipe/holistic/'+file,'dist/client/vision/holistic/'+file);
await mkdir('dist/client/vision/onnx',{recursive:true});
for(const file of ['ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm'])await copyFile('node_modules/onnxruntime-web/dist/'+file,'dist/client/vision/onnx/'+file);
await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
await copyFile('worker/index.js','dist/server/index.js');
try { await copyFile('.openai/hosting.json','dist/.openai/hosting.json'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
await writeFile('dist/server/wrangler.json',JSON.stringify({name:'imkon-ai',main:'index.js',compatibility_date:'2026-11-30',compatibility_flags:['nodejs_compat'],assets:{directory:'../client',binding:'ASSETS',not_found_handling:'single-page-application',run_worker_first:['/api/*']}},null,2));
console.log('Worker API + static client packaged.');
