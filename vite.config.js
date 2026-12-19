import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import worker from './worker/index.js';
import {prepareTinyAsr} from './scripts/prepare-tinyasr.mjs';
import { visionAssets, workerVisionPath, workerVisionScript } from './scripts/vision-assets.mjs';

const serverKeys = ['ACCOUNT_USERNAME', 'ACCOUNT_PASSWORD_SHA256', 'SESSION_SECRET',
  'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID', 'ELEVENLABS_MODEL_ID'];

function localServices(mode, isPreview) {
  function mountApi(server) {
    const values = loadEnv(mode, server.config.envDir, serverKeys);
    const env = Object.fromEntries(serverKeys.map(key => [key, values[key]]));
    env.LOCAL_ROOMS = true;
    server.middlewares.use(async (req, res, next) => {
      if (!req.url.startsWith('/api/')) return next();
      try {
        const scheme = req.socket.encrypted ? 'https' : 'http';
        const url = new URL(req.url, scheme + '://' + req.headers.host);
        const disconnect = new AbortController();
        let output;
        res.once('close', () => {
          disconnect.abort();
          output?.destroy();
        });
        const init = { method: req.method, headers: req.headers, signal:disconnect.signal };
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          init.body = Readable.toWeb(req);
          init.duplex = 'half';
        }
        const reply = await worker.fetch(new Request(url, init), env);
        if (disconnect.signal.aborted) { await reply.body?.cancel(); return; }
        res.writeHead(reply.status, Object.fromEntries(reply.headers));
        if (reply.body) {
          output=Readable.fromWeb(reply.body);
          output.on('error', () => res.destroy()).pipe(res);
        }
        else res.end();
      } catch (error) { next(error); }
    });
  }
  return {
    name: 'imkon-local-services',
    async configResolved(config) {
      if (!isPreview && config.env.VITE_STT_PROVIDER!=='elevenlabs') await prepareTinyAsr();
    },
    configurePreviewServer: mountApi,
    configureServer(server) {
      mountApi(server);
      server.middlewares.use(async (req, res, next) => {
        const path = req.url.split('?')[0];
        if (path === workerVisionPath) {
          try {
            const source = await workerVisionScript();
            res.writeHead(200, {'Content-Type':'text/javascript'});
            res.end(source);
          } catch (error) { next(error); }
          return;
        }
        const asset = visionAssets.get(path);
        if (!asset || !['GET', 'HEAD'].includes(req.method)) return next();
        try {
          const file = resolve(server.config.root, asset);
          const info = await stat(file);
          const type = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };
          res.writeHead(200, { 'Content-Type': type[extname(file)] || 'application/octet-stream', 'Content-Length': info.size });
          if (req.method === 'HEAD') res.end();
          else createReadStream(file).on('error', () => res.destroy()).pipe(res);
        } catch (error) { next(error); }
      });
    }
  };
}

export default defineConfig(({mode,isPreview}) => ({
  plugins: [react(), localServices(mode,isPreview)],
  worker: {format: 'es'},
  build: {outDir: 'dist/client', target: 'es2022', chunkSizeWarningLimit: 700},
  server: {host: '127.0.0.1', port: 4178, fs: {deny: ['.env', '.env.*', '.dev.vars*', '*.{crt,pem}', '**/.git/**','**/.local-models/**']}},
  preview: {host: '127.0.0.1', port: 4178}
}));
