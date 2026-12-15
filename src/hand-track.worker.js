import {FilesetResolver,HandLandmarker} from '@mediapipe/tasks-vision';

// The heavy full-body tracker runs at a lower cadence on slow devices.
// This worker only receives the current frame. No video or points are saved.
let detector;
self.onmessage=async ({data:{image}})=>{
  try {
    if (!image) {
      const files=await FilesetResolver.forVisionTasks('/vision/wasm',true);
      detector=await HandLandmarker.createFromOptions(files,{
        baseOptions:{modelAssetPath:'/vision/hand_landmarker.task',delegate:'CPU'},
        runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.45,
        minHandPresenceConfidence:.45,minTrackingConfidence:.45
      });
      self.postMessage({value:true});
    } else {
      const {landmarks,handedness}=detector.detectForVideo(image,performance.now());
      self.postMessage({value:{landmarks,handedness}});
    }
  } catch (error) {
    self.postMessage({error:error.message||'Qo‘l modeli ishga tushmadi.'});
  } finally { image?.close(); }
};
