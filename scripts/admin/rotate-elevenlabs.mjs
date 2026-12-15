// Secret input is accepted through hidden stdin only. Never log provider error bodies.
import readline from 'node:readline';
import fs from 'node:fs';
process.stdin.setRawMode?.(true);
const rl=readline.createInterface({input:process.stdin,terminal:false});
console.log('Ready for secret JSON on hidden stdin.');
for await (const line of rl) {
 const {key}=JSON.parse(line);
 if(typeof key!=='string'||!key.startsWith('sk_'))throw new Error('Invalid key format');
 const checks={};
 for(const [name,path] of [['voice','/v1/voices/agoC45V78njTIxYzwmSb'],['models','/v1/models']]) {
  const r=await fetch('https://api.elevenlabs.io'+path,{headers:{'xi-api-key':key},signal:AbortSignal.timeout(20000)});checks[name]={status:r.status};
  if(r.ok){const d=await r.json();checks[name].result=name==='models'?d.filter(m=>m.languages?.some(l=>l.language_id==='uz')).map(m=>m.model_id):{name:d.name,voice_id:d.voice_id};}
 }
 console.log(JSON.stringify(checks));
 if(checks.models.status===401&&checks.voice.status===401)throw new Error('Provider rejected key; existing secret preserved');
 const config=fs.readFileSync(process.env.HOME+'/Library/Preferences/.wrangler/config/default.toml','utf8');
 const token=config.match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1];
 if(!token)throw new Error('Cloudflare OAuth session unavailable');
 const r=await fetch('https://api.cloudflare.com/client/v4/accounts/470fe4fee6f0fab458e0118109ff9efc/workers/scripts/imkon-ai-hackathon/secrets',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({name:'ELEVENLABS_API_KEY',text:key,type:'secret_text'}),signal:AbortSignal.timeout(30000)});
 const data=await r.json();console.log(JSON.stringify({cloudflare_status:r.status,success:data.success}));
 if(!r.ok||!data.success)process.exitCode=1;
 rl.close();break;
}
