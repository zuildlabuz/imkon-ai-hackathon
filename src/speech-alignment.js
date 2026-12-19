import {expandSpokenClock} from './uzbek-clock.js';

// Group an apparent word fusion in the report. Keep it as a recognition
// error, including both the expected words and the original spelling.
function resemblesFusion(first,second,heard) {
  const left=first.toLowerCase(),right=second.toLowerCase(),joined=heard.toLowerCase();
  if (left+right===joined) return true;
  const tail=joined.slice(left.length).replaceAll("'",'');
  return left.length>=3 && joined.startsWith(left) && tail[0]===right[0] &&
    tail.length>=2 && tail.length===right.replaceAll("'",'').length;
}

// Compare the prompt with an independently decoded utterance. Never pass the
// prompt into the recognizer or automatically replace a user's words.
export function compareWords(reference,heard) {
  const words=s=>expandSpokenClock(s).normalize('NFC').replace(/[‘’ʻʼ]/gu,"'").match(/[\p{L}\d]+(?:'[\p{L}\d]*)*/gu)||[];
  const a=words(reference),b=words(heard);
  const same=(i,j)=>a[i-1].toLowerCase()===b[j-1].toLowerCase();
  const cost=Array.from({length:a.length+1},(_,i)=>Array.from({length:b.length+1},(_,j)=>i+j));
  for(let i=1;i<=a.length;i++) for(let j=1;j<=b.length;j++){
    cost[i][j]=Math.min(cost[i-1][j]+1,cost[i][j-1]+1,cost[i-1][j-1]+Number(!same(i,j)));
  }
  const errors=[];
  let i=a.length,j=b.length;
  while(i||j) {
    if(i&&j&&same(i,j)){i--;j--;continue;}
    if(i>=2&&j&&cost[i][j]===cost[i-2][j-1]+2&&resemblesFusion(a[i-2],a[i-1],b[j-1])) {
      errors.unshift([a[i-2]+' '+a[i-1],b[--j]]);
      i-=2;
    } else if(i&&j&&cost[i][j]===cost[i-1][j-1]+1) errors.unshift([a[--i],b[--j]]);
    else if(i&&cost[i][j]===cost[i-1][j]+1) errors.unshift([a[--i],null]);
    else errors.unshift([null,b[--j]]);
  }
  return errors;
}
