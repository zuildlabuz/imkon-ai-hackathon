// A worker owns the GPU context, including the first shader compilation.
// Only the latest frame waits behind an in-flight draw on a slower device.
function backgroundSigner(canvas,size,signal,failed) {
  const worker = new Worker(new URL('./sign-avatar.worker.js',import.meta.url),{type:'module'});
  let busy=true, closed=false, previous, frame, resizeTo;
  function send() {
    if (busy || closed) return;
    if (resizeTo) {
      busy=true;
      worker.postMessage({size:resizeTo});
      resizeTo=null;
    } else if (frame) {
      busy=true;
      const {motion,time,blend}=frame;
      worker.postMessage({motion:previous===motion?undefined:motion,time,blend});
      previous=motion;
      frame=null;
    }
  }
  const controls = {
    draw(motion,time,blend=1) { frame={motion,time,blend};send(); },
    resize(size) { resizeTo=size;send(); },
    dispose() {
      if (closed) return;
      closed=true;
      signal.removeEventListener('abort',abort);
      worker.terminate();
    }
  };
  let abort;
  return new Promise((resolve,reject)=>{
    let ready=false;
    abort=()=>{controls.dispose();reject(signal.reason);};
    signal.addEventListener('abort',abort,{once:true});
    function error() {
      controls.dispose();
      if (ready) failed();
      else reject(Error('3D tarjimon yuklanmadi.'));
    }
    worker.onerror=event=>{event.preventDefault();error();};
    worker.onmessage=({data})=>{
      if (data!=='ready') {error();return;}
      busy=false;
      if (!ready) {ready=true;resolve(controls);}
      send();
    };
    try {
      const drawable=canvas.transferControlToOffscreen();
      worker.postMessage({canvas:drawable,size},[drawable]);
    } catch {error();}
  });
}

export async function openSigner(host,signal,failed) {
  signal.throwIfAborted();
  let canvas, active, observer, closed=false;
  function attach() {
    canvas=document.createElement('canvas');
    host.replaceChildren(canvas);
  }
  const size=()=>({width:host.clientWidth,height:host.clientHeight,pixelRatio:window.devicePixelRatio||1});
  function dispose() {
    if (closed) return;
    closed=true;
    signal.removeEventListener('abort',dispose);
    observer?.disconnect();
    canvas?.removeEventListener('webglcontextlost',failed);
    active?.dispose();
    canvas?.remove();
  }
  try {
    attach();
    if (canvas.transferControlToOffscreen && globalThis.Worker) {
      try {active=await backgroundSigner(canvas,size(),signal,failed);}
      catch {signal.throwIfAborted();attach();}
    }
    if (!active) {
      const {createAvatar}=await import('./sign-avatar.js');
      signal.throwIfAborted();
      canvas.addEventListener('webglcontextlost',failed);
      active=await createAvatar(canvas,signal);
      active.resize(size());
    }
    signal.throwIfAborted();
    signal.addEventListener('abort',dispose,{once:true});
    observer=new ResizeObserver(()=>{if(!closed)active.resize(size());});
    observer.observe(host);
    return {draw:active.draw,dispose};
  } catch(error) { dispose();throw error; }
}
