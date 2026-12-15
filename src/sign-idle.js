const period=13.6, blinks=[2.4,6.15,11.7];

// Seconds since entering the visible rest pose. A quicker closure and slower
// opening avoids a mechanical on/off blink. Signing uses recorded lids only.
export function idleBlink(time) {
  const phase=time%period;
  for (const start of blinks) {
    const dt=phase-start;
    if (dt<0 || dt>.214)continue;
    const t=dt<.072 ? dt/.072 : 1-(dt-.072)/.142;
    return t*t*(3-2*t);
  }
  return 0;
}

// Save power between blinks, and suspend all idle draws for hidden tabs,
// offscreen players and users who prefer reduced motion.
export function animateIdle(surface,draw) {
  if(!window.matchMedia || !window.IntersectionObserver)return;
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  if(!reduced.addEventListener)return;
  let visible=false, timer, start;
  function tick(){
    const seconds=(performance.now()-start)/1000;
    draw(seconds);
    const phase=seconds%period;
    timer=setTimeout(tick,blinks.some(t=>phase>=t-.17 && phase<t+.22) ? 32 : 140);
  }
  function refresh(){
    clearTimeout(timer);
    if (!visible || document.hidden || surface.hidden) return;
    if(reduced.matches || document.documentElement.dataset.motion==='reduced'){
      draw(0);
      return;
    }
    start=performance.now();
    tick();
  }
  const observer=new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting;
    refresh();
  });
  observer.observe(surface);
  document.addEventListener('visibilitychange',refresh);
  reduced.addEventListener('change',refresh);
  return ()=>{
    clearTimeout(timer);
    observer.disconnect();
    document.removeEventListener('visibilitychange',refresh);
    reduced.removeEventListener('change',refresh);
  };
}
