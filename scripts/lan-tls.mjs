import {execFileSync} from 'node:child_process';
import {X509Certificate} from 'node:crypto';
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute,join,sep} from 'node:path';
import {loopback} from './lan-server.mjs';

// Only a public leaf certificate remains on disk while the temporary server
// runs. No system trust settings or developer certificates are changed.
export async function meetingTLS({host,project,certFile,keyFile}) {
  let temp;
  async function cleanup() {
    if (temp) await rm(temp,{recursive:true,force:true});
  }
  try {
    if (certFile || keyFile) {
      if (!certFile || !keyFile || !isAbsolute(certFile) || !isAbsolute(keyFile)) {
        throw Error('LAN_CERT_FILE va LAN_KEY_FILE uchun to‘liq fayl yo‘llari kerak.');
      }
      const base=await realpath(project);
      certFile=await realpath(certFile);
      keyFile=await realpath(keyFile);
      if ([certFile,keyFile].some(file=>file.startsWith(base+sep))) {
        throw Error('Sertifikat va maxfiy kalitni loyiha papkasidan tashqarida saqlang.');
      }
    } else {
      temp=await mkdtemp(join(tmpdir(),'imkon-lan-'));
      certFile=join(temp,'imkon.crt');
      keyFile=join(temp,'key.pem');
      const config=join(temp,'openssl.cnf');
      const sans=Array.from(new Set([host,loopback]),ip=>'IP:'+ip).join(',');
      await writeFile(config,[
        '[req]','prompt=no','distinguished_name=dn','x509_extensions=server',
        '[dn]','CN=Imkon AI LAN','[server]','basicConstraints=critical,CA:FALSE',
        'keyUsage=critical,digitalSignature,keyEncipherment','extendedKeyUsage=serverAuth',
        'subjectAltName='+sans
      ].join('\n')+'\n',{mode:0o600});
      execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-sha256','-days','2',
        '-config',config,'-keyout',keyFile,'-out',certFile],{stdio:'ignore',timeout:15000});
      await rm(config);
    }
    const cert=await readFile(certFile), key=await readFile(keyFile);
    if (temp) await rm(keyFile);
    const leaf=new X509Certificate(cert);
    if (!leaf.checkIP(host) || Date.parse(leaf.validFrom)>Date.now() || Date.parse(leaf.validTo)<Date.now()) {
      throw Error('Sertifikat muddati yoki IP manzili mos emas.');
    }
    return {tls:{cert,key},leaf,cleanup,temporary:temp && certFile};
  } catch (error) {
    await cleanup();
    throw error;
  }
}
