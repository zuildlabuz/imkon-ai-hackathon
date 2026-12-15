import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

const bundle=await build({
  stdin:{resolveDir:process.cwd(),contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {flushSync} from 'react-dom';
    import {RoomChat} from './src/LiveRoom.jsx';
    const root=createRoot(document.getElementById('root'));
    window.chat=(room,call)=>flushSync(()=>root.render(React.createElement(RoomChat,{room,call})));
    window.dispose=()=>root.unmount();`},
  bundle:true,write:false,platform:'browser',loader:{'.css':'empty'},jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'
});

function mount(t,mode='sign',capacity=8) {
  const dom=new JSDOM('<div id="root"></div>',{runScripts:'outside-only'});
  const w=dom.window;
  w.eval(bundle.outputFiles[0].text);
  t.after(()=>{w.dispose();w.close();});
  const self={id:'a',name:'Ali',mode},room={self,capacity};
  const call={members:[self,{id:'b',name:'Ali (2)',mode:'voice'}],messages:[]};
  function send(id,author,kind,text='Salom') {
    call.messages.push({id,author,kind,text,time:Date.now()});
  }
  function render() {
    w.chat(room,call);
    return [...w.document.querySelectorAll('.room-message')];
  }
  return {self,room,call,send,render};
}

test('chat sides and group colours follow each sender across input types and a participant leaving',t=>{
  const {self,call,send,render}=mount(t);
  const second=call.members[1],third={id:'c',name:'Anora',mode:'sign'};
  call.members.push(third);
  send('1',second,'voice');
  send('2',self,'sign');
  send('3',third,'sign','<img src="test">');
  send('4',second,'text');
  send('5',self,'text');
  const rows=render();
  assert.deepEqual(rows.map(r=>r.classList.contains('my-message')),[false,true,false,false,true]);
  assert.deepEqual(rows.map(r=>r.querySelector('strong').textContent),['Ali (2)','Siz','Anora','Ali (2)','Siz']);
  assert.deepEqual(rows.map(r=>r.querySelector('.msg-author span').textContent),['Ovoz','Imo-ishora','Imo-ishora','Matn','Matn']);
  assert.equal(rows[2].querySelector('img'),null);
  assert.ok(rows.every(r=>r.querySelector('time').dateTime));
  const tone=rows[2].dataset.tone;
  assert.notEqual(tone,rows[0].dataset.tone);
  assert.equal(rows[0].dataset.tone,rows[3].dataset.tone);
  call.members.splice(1,1);
  call.messages=call.messages.slice(2);
  assert.equal(render()[0].dataset.tone,tone);
});

test('a sent sign cannot claim playback without confirmation for that message',t=>{
  const {self,room,call,send,render}=mount(t);
  send('first',self,'sign');
  send('other',self,'sign');
  const status=()=>render()[0].querySelector('.msg-playback')?.textContent;
  assert.equal(status(),undefined);
  call.voiceStatus={other:'played'};
  assert.equal(status(),undefined);
  for(const state of ['queued','blocked','muted','playing','failed','played']){
    call.voiceStatus={first:state};
    assert.equal(status().includes('ijro etildi'),state==='played');
  }
  assert.match(status(),/Kamida bir qurilmada/);
  room.capacity=2;
  assert.equal(status(),'Ovoz ijro etildi');
  call.messages[0].pending=true;
  assert.equal(status(),undefined);
  assert.ok(render()[0].querySelector('.msg-pending'));
  call.messages[0].failed=true;
  assert.equal(status(),undefined);
  assert.ok(render()[0].querySelector('.msg-retry'));
});

test('voice listener can replay the correct signed word even after a playback error',t=>{
  const {call,send,render}=mount(t,'voice',2);
  call.error='Ovoz ijro etilmadi';
  call.play=message=>{call.replayed=message.id;};
  send('reply',{id:'b',name:'Aziza',mode:'sign'},'sign');
  const button=render()[0].querySelector('.msg-listen');
  assert.equal(button.textContent,'Ovozda eshitish');
  button.click();
  assert.equal(call.replayed,'reply');
});
