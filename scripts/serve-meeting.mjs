import {once} from 'node:events';
import {stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {loadEnv} from 'vite';
import {lanHost,lanPort,loopback,meetingServer} from './lan-server.mjs';
import {meetingTLS} from './lan-tls.mjs';

const project=fileURLToPath(new URL('../',import.meta.url));
const directory=fileURLToPath(new URL('../dist/client/',import.meta.url));
const keys=['ACCOUNT_USERNAME','ACCOUNT_PASSWORD_SHA256','SESSION_SECRET',
  'ELEVENLABS_API_KEY','ELEVENLABS_VOICE_ID','ELEVENLABS_MODEL_ID'];
const servers=[];
let certificate;
async function stop() {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  await certificate?.cleanup();
}

try {
  const host=lanHost(process.env.LAN_HOST);
  const port=lanPort(process.env.LAN_PORT || '4179');
  const httpPort=process.env.LAN_LOOPBACK_PORT && lanPort(process.env.LAN_LOOPBACK_PORT);
  const publicOrigin='https://'+host+':'+port;
  await stat(directory+'index.html');
  const values=loadEnv('production',project,keys);
  const env={...Object.fromEntries(keys.map(key=>[key,values[key]])),LOCAL_ROOMS:true};
  certificate=await meetingTLS({host,project,certFile:process.env.LAN_CERT_FILE,keyFile:process.env.LAN_KEY_FILE});
  async function listen(address,port,tls) {
    const server=await meetingServer({directory,publicOrigin,env,tls});
    servers.push(server);
    server.listen(port,address);
    await once(server,'listening');
  }
  await listen(host,port,certificate.tls);
  if (httpPort) await listen(loopback,httpPort);
  else if (host!==loopback && certificate.leaf.checkIP(loopback)) await listen(loopback,port,certificate.tls);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,stop);
  console.log('Imkon AI — '+publicOrigin+'/');
  if (httpPort) console.log('Faqat shu kompyuterda: http://'+loopback+':'+httpPort+'/');
  else if (servers.length===2) console.log('Faqat shu kompyuterda: https://'+loopback+':'+port+'/');
  if (certificate.temporary) {
    console.warn('Vaqtinchalik sertifikat qurilmalarda avtomatik ishonchga ega emas. LAN.md faylini o‘qing.');
    console.log('Ochiq sertifikat: '+certificate.temporary);
  }
  console.log('Sertifikat SHA-256: '+certificate.leaf.fingerprint256);
  console.log('To‘xtatish uchun Ctrl+C bosing.');
} catch (error) {
  await stop();
  const reason=error.code==='EADDRINUSE' ? 'Port band. LAN_PORT yoki LAN_LOOPBACK_PORT ni o‘zgartiring.' :
    error.code ? 'Yig‘ilma, port, OpenSSL va sertifikat fayllarini tekshiring ('+error.code+').' :
    /^(?:LAN_|Sertifikat|Port )/.test(error.message) ? error.message : 'HTTPS serverini ishga tushirib bo‘lmadi. LAN.md faylini tekshiring.';
  console.error(reason);
  process.exitCode=1;
}
