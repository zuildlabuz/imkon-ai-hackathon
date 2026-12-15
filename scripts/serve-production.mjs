import {createServer} from 'node:http';
import {isIP} from 'node:net';
import {realpath,stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import worker from '../worker/index.js';
import {api,asset,finish} from './lan-server.mjs';

const origin='https://imkon.terantrade.uz';
const hostname=new URL(origin).host;
const keys=['ACCOUNT_USERNAME','ACCOUNT_PASSWORD_SHA256','SESSION_SECRET',
  'ELEVENLABS_API_KEY','ELEVENLABS_VOICE_ID','ELEVENLABS_MODEL_ID',
  'TURN_URLS','TURN_URL','TURN_SECRET'];

function configuration(values) {
  const env={LOCAL_ROOMS:true};
  for (const key of keys) if (values[key]) env[key]=values[key];
  if (values.PUBLIC_ORIGIN!==origin) throw Error('Invalid PUBLIC_ORIGIN');
  if (!env.ACCOUNT_USERNAME?.trim() || env.ACCOUNT_USERNAME.length>80) throw Error('Invalid ACCOUNT_USERNAME');
  if (!/^[a-f0-9]{64}$/.test(env.ACCOUNT_PASSWORD_SHA256)) throw Error('Invalid ACCOUNT_PASSWORD_SHA256');
  if (!(env.SESSION_SECRET?.trim().length>=32)) throw Error('Invalid SESSION_SECRET');
  if (!env.ELEVENLABS_API_KEY?.trim()) throw Error('Missing ELEVENLABS_API_KEY');
  return env;
}

// Bind the container port only to host loopback. Its sole upstream must
// overwrite Host, X-Forwarded-Proto and X-Forwarded-For on every request.
// One process owns the room map. Do not add load-balanced replicas.
export async function productionServer({
  directory=fileURLToPath(new URL('../dist/client/',import.meta.url)),
  env=process.env,handler=worker
}={}) {
  const config=configuration(env);
  const root=await realpath(directory);
  if (!(await stat(resolve(root,'index.html'))).isFile()) throw Error('Client build missing');
  return createServer({headersTimeout:10000,requestTimeout:60000},async(req,res)=>{
    try {
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Permissions-Policy','camera=(self), microphone=(self), geolocation=()');
      res.setHeader('Content-Security-Policy',"base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
      if (req.url==='/healthz' && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-proto']) {
        if (!['GET','HEAD'].includes(req.method)) return finish(res,405);
        res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'});
        return res.end('ok\n');
      }
      if (req.headers.host!==hostname || req.headersDistinct.host.length!==1) return finish(res,421);
      const ip=req.headers['x-forwarded-for'];
      if (req.headers['x-forwarded-proto']!=='https' || !isIP(ip)) return finish(res,403);
      const raw=req.url.split('?')[0];
      if (!raw.startsWith('/') || raw.startsWith('//') || /[\\#]|%2f|%5c/i.test(raw)) return finish(res,400);
      const path=decodeURIComponent(raw);
      if (/[\x00-\x1f\\]/.test(path) || path.split('/').some(p=>p.startsWith('.'))) return finish(res,404);
      if (path.startsWith('/api/')) {
        if (path!==raw) return finish(res,400);
        if (req.headers.origin && req.headers.origin!==origin) return finish(res,403);
        if (!['GET','POST'].includes(req.method)) return finish(res,405);
        return await api(req,res,new URL(req.url,origin),config,handler,ip);
      }
      return await asset(req,res,path,root,origin,{production:true});
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      finish(res,error instanceof URIError ? 400 : ['ENOENT','ENOTDIR'].includes(error.code) ? 404 : 500);
    }
  });
}

if (import.meta.main) {
  const server=await productionServer();
  server.listen(3000,'0.0.0.0',()=>console.log('Imkon AI listening on port 3000'));
  function stop() {
    server.close();
    setTimeout(()=>server.closeAllConnections(),5000).unref();
  }
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal,stop);
}
