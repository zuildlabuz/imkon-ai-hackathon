import {loadRecognizer} from './tinyasr-engine.js';

loadRecognizer().then(recognize=>{
  self.onmessage=({data})=>{
    try { self.postMessage({text:recognize(data)}); }
    catch { self.postMessage({error:true}); }
  };
  self.postMessage({ready:true});
}).catch(()=>self.postMessage({error:true}));
