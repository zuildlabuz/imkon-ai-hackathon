import {FilesetResolver,HandLandmarker} from '@mediapipe/tasks-vision';

// One persistent VIDEO task. Only a GPU failure should trigger a CPU retry.
// A camera restart creates a new worker, visibility changes may reset media time.
let detector,delegate,last=-1,offset=0;
async function open(files,target,warmup){
  let task;
  try {
    task=await HandLandmarker.createFromOptions(files,{
      baseOptions:{modelAssetPath:'/vision/hand_landmarker.task',delegate:target},
      runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.45,
      minHandPresenceConfidence:.45,minTrackingConfidence:.45
    });
    // Compile shaders off the camera path. No warm-up points enter the buffer.
    if(target==='GPU' && warmup){
      task.detectForVideo(new OffscreenCanvas(64,64),0);
      last=0;
    }
    delegate=target;
    return task;
  } catch(error){task?.close();throw error;}
}

self.onmessage=async ({data})=>{
  const {image,timestampMs}=data;
  try {
    const start=performance.now();
    if (!image) {
      const files=await FilesetResolver.forVisionTasks('/vision/wasm',true);
      detector=await open(files,data.delegate||'CPU',data.warmup===true);
      self.postMessage({value:true});
    } else {
      const media=Number.isFinite(timestampMs)?timestampMs:start;
      if(media+offset<=last)offset=last+1-media;
      last=media+offset;
      const {landmarks,handedness}=detector.detectForVideo(image,last);
      self.postMessage({value:{landmarks,handedness,delegate,detectMs:performance.now()-start}});
    }
  } catch (error) {
    self.postMessage({error:error.message||'Qo‘l modeli ishga tushmadi.'});
  } finally { image?.close(); }
};
