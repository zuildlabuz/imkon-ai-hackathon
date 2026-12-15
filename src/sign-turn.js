// Segment with the video's clock: a short rest separates signs, a longer
// pause ends a spoken turn. A stalled/hidden camera never fires a wall timer.
export function createSignTurn(preview,send) {
  let words=[], lastEnd=0, lastTime=-Infinity, epoch;
  function reset() {
    if(words.length)preview('');
    words=[];lastEnd=0;lastTime=-Infinity;epoch=undefined;
  }
  function speak() {
    if(!words.length)return;
    const text=words.join(' ');
    reset();
    send(text);
  }
  function verified(text,clip,current) {
    if(current!==epoch)reset();
    if(words.length && (clip.start-lastEnd>950 || words.join(' ').length+text.length>990))speak();
    epoch=current;
    // A gesture spanning the rolling window boundary may be seen twice.
    if(!words.length || clip.start>=lastEnd || words.at(-1)!==text)words.push(text);
    lastEnd=clip.end;
    preview(words.join(' '));
  }
  function observe(phase,time,current) {
    if(!words.length)return;
    if(current!==epoch || time<lastTime || time-lastEnd>5500)return reset();
    lastTime=time;
    if(phase==='face')return;
    if(phase==='short')return reset();
    if((phase==='ready'||phase==='rest'||phase==='still') && time-lastEnd>=950)speak();
  }
  return {verified,observe,reset};
}
