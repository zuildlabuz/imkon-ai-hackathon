import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {base,revision,relaxed,runtime,vad,weights} from '../src/tinyasr-model.js';

// Digests cover the unpacked bytes actually served to browsers. Split the large
// model to keep each static asset under the hosting limit.
const assets=[
  ['LICENSE',['LICENSE.txt'],'3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986'],
  ['web/tinyasr-relaxed.wasm',[relaxed],'17149fde54694979fb5472b29656e644e84f127bf36a564d22f72d60d184a95a'],
  ['web/tinyasr.wasm',[runtime],'7642ae2eb12ddaa1096ab9667b56a1a1989e5485f8a2c462bb0a592941093ad9'],
  ['models/silero_vad.onnx.gz',[vad],'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31'],
  ['models/uz.tzf.gz',weights,'1d792a998e99f902e9fb5222efcbf9c0672bcd933f7b547f796dc5e29586058a']
];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function prepareTinyAsr(directory='public'+base) {
  await mkdir(directory,{recursive:true});
  for(const [source,files,hash] of assets) {
    const paths=files.map(name=>directory+'/'+name);
    try {
      if(digest(Buffer.concat(await Promise.all(paths.map(path=>readFile(path)))))===hash) continue;
    } catch(error) {
      if(error.code!=='ENOENT') throw error;
    }
    console.log('TinyASR • '+source);
    const url='https://raw.githubusercontent.com/dkaraush/tinyasr/'+revision+'/'+source;
    const response=await fetch(url,{signal:AbortSignal.timeout(120000)});
    if(!response.ok) throw Error('TinyASR download failed ('+response.status+'): '+source);
    const body=Buffer.from(await response.arrayBuffer());
    const data=source.endsWith('.gz') ? gunzipSync(body,{maxOutputLength:42000000}) : body;
    if(digest(data)!==hash) throw Error('TinyASR checksum mismatch: '+source);
    const size=Math.ceil(data.length/files.length);
    for(const [i,path] of paths.entries()) await writeFile(path,data.subarray(i*size,(i+1)*size));
  }
}
