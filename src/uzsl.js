// UzSLR input contract: 32 frames, 118 face/hand points, xy + temporal differences.
export const SIGN_LABELS=['assalomu_alaykum','bahor','birga',"bo'sh",'bosh_kiyim','boshlanishi','bozor','eshik','futbol','iltimos','internet','javob','jismoniy_tarbiya','karam','kartoshka','kichik','kitob',"ko'prik",'likopcha','maktab','mehmonxona','mehribon','metro','musiqa',"o'simlik_yog'i", "o'ynash",'ochish','ot','ovqat_tayyorlash','oxiri','poezd','pomidor','qidirish','qish',"qo'ziqorin",'qor',"qorong'i",'quyon','restoran',"sariyog'",'shokolad','sovun','stakan','televizor','tosh','toza','turish',"yomg'ir",'yopish','yordam_berish'];
export const FACE_POINTS=[0,61,185,40,39,37,267,269,270,409,291,146,91,181,84,17,314,405,321,375,78,191,80,81,82,13,312,311,310,415,95,88,178,87,14,317,402,318,324,308];
export const EYE_POINTS=[33,7,163,144,145,153,154,155,133,246,161,160,159,158,157,173,263,249,390,373,374,380,381,382,362,466,388,387,386,385,384,398];
export const POINT_COUNT=118, FRAME_COUNT=32, CHANNELS=708;
export const signText=label=>label.replaceAll('_',' ').replaceAll("'",'‘');
export function selectPoints(result){
 const face=result.faceLandmarks||[];
 const points=[...FACE_POINTS.map(i=>face[i]),...Array.from({length:21},(_,i)=>result.leftHandLandmarks?.[i]),...Array.from({length:21},(_,i)=>result.rightHandLandmarks?.[i]),...[1,2,98,327,...EYE_POINTS].map(i=>face[i])];
 return Float32Array.from(points.flatMap(p=>[Number.isFinite(p?.x)?p.x:0,Number.isFinite(p?.y)?p.y:0]));
}
export function preprocessSequence(frames){
 if(frames.length!==FRAME_COUNT||frames.some(f=>f.length!==POINT_COUNT*2||f.some(v=>!Number.isFinite(v))))throw new Error('UzSL: 32 ta to‘liq kadr kerak.');
 const center=[0,0],centerIndex=FACE_POINTS.indexOf(17)*2;
 for(const f of frames)for(let axis=0;axis<2;axis++)center[axis]+=f[centerIndex+axis]/FRAME_COUNT;
 const mean=[0,0],variance=[0,0],count=FRAME_COUNT*POINT_COUNT;
 for(const f of frames)for(let j=0;j<f.length;j++)mean[j%2]+=(f[j]-center[j%2])/count;
 for(const f of frames)for(let j=0;j<f.length;j++)variance[j%2]+=((f[j]-center[j%2])-mean[j%2])**2/count;
 const std=variance.map(v=>Math.max(Math.sqrt(v),1e-6));
 const normalized=frames.map(f=>Float32Array.from(f,(x,j)=>(x-center[j%2])/std[j%2]));
 const output=new Float32Array(FRAME_COUNT*CHANNELS),width=POINT_COUNT*2;
 for(let t=0;t<FRAME_COUNT;t++)for(let j=0;j<width;j++){
  output[t*CHANNELS+j]=normalized[t][j];
  output[t*CHANNELS+width+j]=t?normalized[t][j]-normalized[t-1][j]:0;
  output[t*CHANNELS+width*2+j]=t<FRAME_COUNT-2?normalized[t+2][j]-normalized[t][j]:0;
 }
 return output;
}
export function decodePrediction(logits,{threshold=.85,margin=.25}={}){
 if(logits.length!==SIGN_LABELS.length||Array.from(logits).some(v=>!Number.isFinite(v)))return null;
 const max=Math.max(...logits),values=Array.from(logits,x=>Math.exp(x-max)),sum=values.reduce((a,b)=>a+b,0);
 const ranked=values.map((v,index)=>({index,score:v/sum})).sort((a,b)=>b.score-a.score);
 if(ranked[0].score<threshold||ranked[0].score-ranked[1].score<margin)return null;
 const top=ranked[0];return {label:SIGN_LABELS[top.index],text:signText(SIGN_LABELS[top.index]),score:top.score};
}
export function createSignCollector(){
 let frames=[],lastTime=-Infinity,absentAt=null,locked=false,startTime=0;
 return {
  reset(){frames=[];lastTime=-Infinity;absentAt=null;locked=false;startTime=0;},
  push(result,now){
   // A trained isolated-sign classifier has no unknown class: require hands to leave
   // the frame between signs and explicit user confirmation before speaking.
   const visible=!!result.faceLandmarks?.length&&!!(result.leftHandLandmarks?.length||result.rightHandLandmarks?.length);
   if(!visible){frames=[];if(absentAt===null)absentAt=now;if(now-absentAt>=600)locked=false;return {size:0,locked};}
   absentAt=null;if(locked)return {size:0,locked:true};
   if(now-lastTime>600)frames=[];
   if(now-lastTime<65)return {size:frames.length};
   if(!frames.length)startTime=now;
   lastTime=now;frames.push(selectPoints(result));
   if(frames.length<FRAME_COUNT)return {size:frames.length};
   const sequence=frames;frames=[];locked=true;
   return {size:FRAME_COUNT,sequence,duration:now-startTime,locked:true};
  }
 };
}
