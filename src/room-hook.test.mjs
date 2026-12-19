import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

// Use the real hook and speech player with deterministic room, mic and peer callbacks.
const stubs={
  'room-client':`export function connectRoom(room,events){
    window.channel=events;
    events.onConnection('online');
    window.receipts=[];
    return {close(){}, async send(message){
      if(message.type==='playback')window.receipts.push(message);
      else events.onMessage({...message,author:room.self});
    }};
  }`,
  'room-audio':`export function createRoomAudio(events){
    window.peer=events;
    return {resume(){},close(){},setOutput(){},setStream(s){window.outgoing=s;},
      update(members){window.roster=members;}};
  }`,
  'live-voice':`export async function listenForTurns(options){window.mic=options;}`
};
let bundle;
async function mount(t,mode,iceServers) {
  bundle??=await build({
    stdin:{resolveDir:process.cwd(),contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import {useRoom} from './src/use-room.js';
      const root=createRoot(document.getElementById('root'));
      function Test(){window.call=useRoom(window.room,()=>{},()=>{});return null;}
      window.act=flushSync;
      flushSync(()=>root.render(React.createElement(Test)));
      window.dispose=()=>root.unmount();
    `},
    plugins:[{name:'room-fixtures',setup(builder){
      builder.onLoad({filter:/\/(room-audio|room-client|live-voice)\.js$/},({path})=>({
        contents:stubs[path.split('/').pop().slice(0,-3)]
      }));
    }}],
    bundle:true,write:false,platform:'browser',define:{'process.env.NODE_ENV':'"production"'}
  });
  const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost/',runScripts:'outside-only'});
  const w=dom.window;
  t.after(()=>{w.dispose();w.close();});
  w.room={iceServers,self:{id:'self',mode},code:'EXAMPLE123',token:'fixture',members:[{id:'peer',mode:'voice'}],messages:[]};
  w.fetch=async()=>new Response(new Uint8Array(512));
  w.URL.createObjectURL=()=> 'blob:fixture';
  w.URL.revokeObjectURL=()=>{};
  w.sounds=[];
  w.Audio=class {
    constructor(){this.currentTime=0;this.paused=true;w.sounds.push(this);}
    async play(){this.paused=false;this.onplaying?.();}
    pause(){this.paused=true;this.onpause?.();}
  };
  w.eval(bundle.outputFiles[0].text);
  return w;
}

test('typed self messages play signs, self-recognized signs do not echo, disconnect stops the stage',async t=>{
  const w=await mount(t,'sign');
  w.act(()=>{w.call.setCamera(true);w.call.publish('sign','Rahmat');});
  assert.equal(w.call.signed,null);
  w.act(()=>{w.call.publish('text','Salom');});
  assert.equal(w.call.signed.text,'Salom');
  w.act(()=>{w.channel.onConnection('connecting');w.call.setCamera(true);});
  assert.equal(w.call.camera,false);
  assert.equal(w.call.signed,null);
  assert.equal(w.call.signBusy,false);
});

test('local and remote speech both hold AI, mute cancels the queue, and disconnect blocks late permission',async t=>{
  const w=await mount(t,'voice');
  const sign=id=>w.channel.onMessage({id,author:{id:'signer'},kind:'sign',text:'Salom'});
  const stream={};
  w.act(()=>{w.call.toggleMic();w.mic.onStream(stream);w.mic.onActivity(true);sign(1);});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(w.sounds.length,1);
  assert.equal(w.sounds[0].paused,true);
  assert.equal(w.outgoing,stream);
  w.act(()=>{w.peer.onSpeaking('peer',true);w.mic.onActivity(false);});
  assert.equal(w.sounds[0].paused,true);
  w.act(()=>w.peer.onSpeaking('peer',false));
  assert.equal(w.sounds[0].paused,false);
  assert.equal(w.outgoing,null);
  w.act(()=>w.peer.onSpeaking('peer',true));
  assert.equal(w.sounds[0].paused,true);
  assert.equal(w.outgoing,stream);
  w.act(()=>{sign(2);w.call.toggleOutput();w.peer.onSpeaking('peer',false);});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(w.sounds.length,1);
  assert.equal(w.sounds[0].paused,true);
  assert.equal(w.call.muted,true);
  w.act(()=>w.channel.onConnection('connecting'));
  assert.ok(w.mic.signal.aborted);
  assert.equal(w.call.mic,'off');
  assert.equal(w.outgoing,null);
  let released=false;
  w.mic.onStream({getTracks:()=>[{stop(){released=true;}}]});
  assert.equal(released,true);
  w.act(()=>w.channel.onConnection('online'));
  assert.equal(w.call.mic,'off');
  assert.equal(w.call.muted,true);
});

test('losing signaling cancels active and queued speech without replay or self voice echo',async t=>{
  const w=await mount(t,'voice');
  w.act(()=>{w.call.publish('voice','Salom');});
  assert.equal(w.sounds.length,0);
  w.act(()=>{
    for (const id of [1,2]) w.channel.onMessage({id,author:{id:'guest'},kind:'sign',text:'Rahmat'});
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(w.sounds.length,1);
  assert.equal(w.sounds[0].paused,false);
  w.act(()=>{w.channel.onConnection('connecting');w.channel.onConnection('online');});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(w.sounds[0].paused,true);
  assert.equal(w.sounds.length,1);
  assert.equal(w.call.speaking,false);
  assert.equal(w.call.playback,null);
});

test('a signed word is audible locally without a voice listener, then routes to the listener only',async t=>{
  const w=await mount(t,'sign');
  const settle=()=>new Promise(resolve=>setTimeout(resolve,10));
  const self=w.room.self, listener=w.room.members[0];
  w.act(()=>{w.channel.onMembers([self]);w.call.publish('sign','Bozor');});
  await settle();
  assert.equal(w.sounds.length,1);
  assert.equal(w.sounds[0].paused,false);
  assert.equal(w.call.signed,null);
  assert.equal(w.call.speaking,true);
  w.act(()=>w.sounds[0].onended());
  await settle();
  w.act(()=>{w.channel.onMembers([self,listener]);w.call.publish('sign','Salom');});
  await settle();
  assert.equal(w.sounds.length,1,'no automatic echo when a voice participant hears the sign');
  const mine=w.call.messages.find(m=>m.text==='Salom');
  w.act(()=>w.call.readSign(mine));
  await settle();
  assert.equal(w.sounds.length,2,'the signer can still choose local playback');
  w.act(()=>{w.call.toggleOutput();w.channel.onMembers([self]);w.call.publish('sign','Rahmat');});
  await settle();
  assert.equal(w.sounds[1].paused,true);
  assert.equal(w.sounds.length,2,'mute also applies to solo signing');
  w.act(()=>{w.call.toggleOutput();w.call.publish('sign','Kitob');});
  await settle();
  assert.equal(w.sounds.length,3,'a listener leaving restores local speech');
});

test('blocked AI playback resumes on a tap without losing the next sign or resynthesizing',async t=>{
  const w=await mount(t,'voice');
  const settle=()=>new Promise(resolve=>setTimeout(resolve,10));
  let requests=0,plays=0;
  w.fetch=async()=>{requests++;return new Response(new Uint8Array(512));};
  const original=w.Audio.prototype.play;
  w.Audio.prototype.play=function(){
    if(!plays++)return Promise.reject(new w.DOMException('user activation','NotAllowedError'));
    return original.call(this);
  };
  const sign=(id,text)=>w.channel.onMessage({id,author:{id:'guest'},kind:'sign',text});
  w.act(()=>{sign(1,'Kitob');sign(2,'Metro');});
  await settle();
  assert.equal(w.call.blocked,true);
  assert.equal(w.call.speaking,false);
  assert.equal(requests,1);
  w.act(()=>w.call.resume());
  assert.equal(plays,2,'play is called during the gesture');
  await settle();
  assert.equal(w.call.blocked,false);
  assert.equal(w.call.speaking,true);
  assert.equal(requests,1);
  w.act(()=>w.sounds[0].onended());
  await settle();
  assert.equal(requests,2);
  assert.equal(w.call.playback.text,'Metro');
  assert.equal(w.sounds[1].paused,false);
});


test('only the voice transport receives the current room relay details',async t=>{
  const servers=[{urls:['turn:relay.test:3478'],username:'fixture',credential:'fixture'}];
  const voice=await mount(t,'voice',servers);
  assert.equal(voice.peer.iceServers,servers);
  const signer=await mount(t,'sign',servers);
  assert.equal(signer.peer,undefined);
});

test('an uninterrupted noisy mic cannot starve a sign, and receipts follow actual playback',async t=>{
  const w=await mount(t,'voice');
  w.act(()=>{w.call.toggleMic();w.mic.onActivity(true);
    w.channel.onMessage({id:'abc',kind:'sign',text:'Bozor',author:{id:'guest'}});});
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(w.sounds[0].paused,true);
  assert.equal(w.receipts[0].status,'queued');
  await new Promise(resolve=>setTimeout(resolve,2250));
  assert.equal(w.sounds[0].paused,false);
  assert.equal(w.receipts.at(-1).status,'playing');
  w.act(()=>w.sounds[0].onended());
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(w.receipts.at(-1).status,'played');
  w.act(()=>{w.call.toggleOutput();w.channel.onMessage({id:'def',kind:'sign',text:'Salom',author:{id:'guest'}});});
  assert.equal(w.receipts.at(-1).status,'muted');
});

test('a dictionary example stays private and immediately yields to a real room turn', async t=>{
  const w=await mount(t,'sign');
  w.act(()=>w.call.sample('Bozor'));
  assert.equal(w.call.signed.example,true);
  const demo=w.call.signed.id;
  assert.equal(w.call.messages.length,0);
  assert.equal(w.sounds.length,0);
  w.act(()=>w.channel.onMessage({kind:'voice',author:{id:'peer'},text:'Rahmat',id:'msg1'}));
  assert.equal(w.call.signed.text,'Rahmat');
  assert.equal(w.call.queued,0);
  w.act(()=>{w.call.finishSign(demo);w.call.sample('Kitob');});
  assert.equal(w.call.signed.text,'Rahmat');
  assert.equal(w.call.messages.length,1);
});

test('a second spoken turn stays behind every part of the first one',async t=>{
  const w=await mount(t,'voice');
  const first='Salom '.repeat(410).trim();
  w.act(()=>{
    w.call.publish('voice',first);
    w.call.publish('voice','Ikkinchi gap.');
  });
  const texts=Array.from(w.call.messages,m=>m.text);
  assert.equal(texts.pop(),'Ikkinchi gap.');
  assert.equal(texts.join(' '),first);
  assert.ok(texts.every(text=>text.length<=1000));
});
