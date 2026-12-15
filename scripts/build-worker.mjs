import {dirname} from 'node:path';
import {visionAssets,workerVisionPath,workerVisionScript} from './vision-assets.mjs';
import {mkdir,writeFile,readFile,copyFile,cp} from 'node:fs/promises';
await mkdir('dist/client/vision/wasm',{recursive:true});await cp('node_modules/@mediapipe/tasks-vision/wasm','dist/client/vision/wasm',{recursive:true});
for (const [url, source] of visionAssets) {
  const target = 'dist/client' + url;
  await mkdir(dirname(target), {recursive: true});
  await copyFile(source, target);
}
await writeFile('dist/client'+workerVisionPath,await workerVisionScript());
await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
await copyFile('worker/index.js','dist/server/index.js');
await copyFile('worker/rooms.js','dist/server/rooms.js');
const {durable_objects,migrations}=JSON.parse(await readFile('wrangler.cloudflare.json','utf8'));
try { await copyFile('.openai/hosting.json','dist/.openai/hosting.json'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
await writeFile('dist/server/wrangler.json',JSON.stringify({durable_objects,migrations,name:'imkon-ai',main:'index.js',compatibility_date:'2026-11-30',compatibility_flags:['nodejs_compat'],assets:{directory:'../client',binding:'ASSETS',not_found_handling:'single-page-application',run_worker_first:['/api/*']}},null,2));
console.log('Worker API + static client packaged.');
