import {createReadStream} from 'node:fs';
import {readFile,realpath,stat} from 'node:fs/promises';
import {createServer as http} from 'node:http';
import {createServer as https} from 'node:https';
import {isIPv4} from 'node:net';
import {networkInterfaces} from 'node:os';
import {extname,resolve,sep} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
import worker from '../worker/index.js';

export const loopback='127.0.0.1';
const privateIP = ip => isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);

export function lanHost(requested,interfaces=networkInterfaces()) {
  if (requested===loopback) return requested;
  const addresses=new Set();
  for (const [name,entries] of Object.entries(interfaces)) {
    // Do not select VPNs, containers or virtual bridges automatically.
    if (!requested && !/^(?:en\w+|eth\d+|wl\w+|Wi-Fi|Ethernet(?: \d+)?)$/i.test(name)) continue;
    for (const {address,internal} of entries || []) {
      if (!internal && privateIP(address)) addresses.add(address);
    }
  }
  if (requested && addresses.has(requested)) return requested;
  if (!requested && addresses.size===1) return [...addresses][0];
  throw Error('LAN_HOST uchun shu kompyuterning Wi-Fi yoki Ethernet tarmog‘idagi mahalliy IPv4 manzilini kiriting.');
}

export function lanPort(value) {
  if (!/^\d{4,5}$/.test(value) || +value<1024 || +value>65535) {
    throw Error('Port 1024 va 65535 oralig‘ida bo‘lishi kerak.');
  }
  return Number(value);
}

const types={
  html:'text/html; charset=utf-8', js:'text/javascript', mjs:'text/javascript', css:'text/css',
  json:'application/json', webmanifest:'application/manifest+json', wasm:'application/wasm',
  glb:'model/gltf-binary', svg:'image/svg+xml', png:'image/png', ico:'image/x-icon', jpg:'image/jpeg',
  webp:'image/webp', gif:'image/gif', mp4:'video/mp4', vtt:'text/vtt', txt:'text/plain; charset=utf-8',
  ...Object.fromEntries(['bin','binarypb','data','onnx','task','tflite'].map(ext=>[ext,'application/octet-stream']))
};

export function finish(res,status) {
  res.writeHead(status,{'Cache-Control':'no-store'});
  res.end();
}

export async function asset(req,res,path,root,publicOrigin,{production=false}={}) {
  if (!['GET','HEAD'].includes(req.method)) return finish(res,405);
  if (path==='/') path='/index.html';
  const ext=extname(path).slice(1);
  if (!Object.hasOwn(types,ext)) return finish(res,404);
  const file=await realpath(resolve(root,'.'+path));
  if (!file.startsWith(root+sep)) return finish(res,404);
  const info=await stat(file);
  if (!info.isFile()) return finish(res,404);
  res.setHeader('Content-Type',types[ext]);
  res.setHeader('Cache-Control',production?'no-cache':'private, no-cache');
  if (path==='/index.html') {
    const source=await readFile(file,'utf8');
    const html=production ? source.replaceAll('https://imkon.zuildlab.uz',publicOrigin) :
      source.replace('</head>','<meta name="imkon-lan-origin" content="'+publicOrigin+'"></head>');
    res.setHeader('Content-Length',Buffer.byteLength(html));
    return res.end(req.method==='HEAD' ? undefined : html);
  }
  if (production) {
    // Vite names are content-addressed. The ML files keep their names across
    // releases and must revalidate, but can reuse the cached response body.
    const hashed=/^\/assets\/[^/]+-[a-z0-9_-]{8}\.(?:js|css|wasm)$/i.test(path);
    res.setHeader('Cache-Control',hashed?'public, max-age=31536000, immutable':'public, no-cache');
    const tag='W/"'+info.size.toString(16)+'-'+info.mtimeMs.toString(16)+'"';
    res.setHeader('ETag',tag);
    const compressible=info.size>=1024 && /^(?:js|mjs|css|json|svg|webmanifest|vtt|txt)$/.test(ext);
    const precompressed=ext==='wasm'||ext==='glb';
    if (compressible || precompressed) res.setHeader('Vary','Accept-Encoding');
    if (req.headers['if-none-match']?.split(/,\s*/).includes(tag)) {
      res.statusCode=304;
      return res.end();
    }
    const gzip=/(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding']||'');
    if (precompressed && gzip) {
      const packed=await realpath(file+'.gz').catch(()=>null);
      if (packed===file+'.gz') {
        res.setHeader('Content-Encoding','gzip');
        res.setHeader('Content-Length',(await stat(packed)).size);
        if (req.method==='HEAD') return res.end();
        return pipeline(createReadStream(packed),res);
      }
    }
    if (compressible && gzip) {
      res.setHeader('Content-Encoding','gzip');
      if (req.method==='HEAD') return res.end();
      return pipeline(createReadStream(file),createGzip({level:4}),res);
    }
  }
  let start=0, end=info.size-1;
  if (ext==='mp4') {
    res.setHeader('Accept-Ranges','bytes');
    if (req.headers.range) {
      const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (match) {
        start=match[1] ? Number(match[1]) : Math.max(0,info.size-Number(match[2]));
        if (match[1] && match[2]) end=Math.min(end,Number(match[2]));
      }
      if (!match || start>end) {
        res.setHeader('Content-Range','bytes */'+info.size);
        return finish(res,416);
      }
      res.statusCode=206;
      res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+info.size);
    }
  }
  res.setHeader('Content-Length',end-start+1);
  if (req.method==='HEAD' || !info.size) return res.end();
  await pipeline(createReadStream(file,{start,end}),res);
}

export async function api(req,res,url,env,handler,clientIP=req.socket.remoteAddress) {
  const controller=new AbortController();
  res.once('close',()=>{ if (!res.writableFinished) controller.abort(); });
  const headers=new Headers();
  for (const name of ['cookie','origin','content-type','sec-fetch-site','authorization','x-imkon-room','last-event-id']) {
    if (req.headers[name]) headers.set(name,req.headers[name]);
  }
  // The LAN server always uses the socket. Only the dedicated proxy adapter
  // may supply a validated address from its trusted upstream.
  headers.set('cf-connecting-ip',clientIP);
  const init={method:req.method,headers,signal:controller.signal};
  if (req.method==='POST') {
    const limit=url.pathname==='/api/transcribe' ? 8*1024*1024 :
      url.pathname==='/api/login' ? 2048 : url.pathname==='/api/speech' ? 10000 : 64*1024;
    let size=0;
    const chunks=[];
    for await (const chunk of req.iterator({destroyOnReturn:false})) {
      size+=chunk.length;
      if (size>limit) {
        res.setHeader('Connection','close');
        return finish(res,413);
      }
      chunks.push(chunk);
    }
    init.body=Buffer.concat(chunks);
    headers.set('content-length',String(size));
  }
  const reply=await handler.fetch(new Request(url,init),env);
  if (controller.signal.aborted) return reply.body?.cancel();
  const outgoing=Object.fromEntries(reply.headers);
  const cookies=reply.headers.getSetCookie();
  if (cookies.length) outgoing['set-cookie']=cookies;
  res.writeHead(reply.status,outgoing);
  if (!reply.body) return res.end();
  res.flushHeaders();
  // Do not buffer room events. On disconnect fromWeb cancels the Web reader,
  // and the request signal above also releases the worker's room subscription.
  await pipeline(Readable.fromWeb(reply.body,{signal:controller.signal}),res);
}

// The launcher binds each server to one explicit address. Derive the expected
// Host from that socket rather than trusting browser headers or a proxy.
export async function meetingServer({directory,tls,publicOrigin,env,handler=worker}) {
  const root=await realpath(directory);
  const origin=new URL(publicOrigin);
  if (origin.protocol!=='https:' || origin.origin!==publicOrigin ||
      (origin.hostname!==loopback && !privateIP(origin.hostname))) throw Error('LAN manzili yaroqsiz.');
  async function serve(req,res) {
    try {
      const {localAddress,localPort,remoteAddress,encrypted}=req.socket;
      if (!encrypted && localAddress!==loopback) return finish(res,403);
      if (remoteAddress!==loopback && !privateIP(remoteAddress)) return finish(res,403);
      const host=localAddress+':'+localPort;
      if (req.headers.host!==host) return finish(res,421);
      const here=(encrypted ? 'https://' : 'http://')+host;
      const raw=req.url.split('?')[0];
      if (!raw.startsWith('/') || raw.startsWith('//') || /[\\#]|%2f|%5c/i.test(raw)) return finish(res,400);
      const path=decodeURIComponent(raw);
      if (/[\x00-\x1f\\]/.test(path) || path.split('/').some(p=>p.startsWith('.'))) return finish(res,404);
      if (path.startsWith('/api/')) {
        if (req.headers.origin && req.headers.origin!==here) return finish(res,403);
        if (!['GET','POST'].includes(req.method)) return finish(res,405);
        return await api(req,res,new URL(req.url,here),env,handler);
      }
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('X-Frame-Options','DENY');
      return await asset(req,res,path,root,publicOrigin);
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      finish(res,error instanceof URIError ? 400 : ['ENOENT','ENOTDIR'].includes(error.code) ? 404 : 500);
    }
  }
  return tls ? https({...tls,minVersion:'TLSv1.2'},serve) : http(serve);
}
