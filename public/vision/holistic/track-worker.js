// Holistic's classic scripts expect their data and WASM relative to this worker.
importScripts('holistic-worker.js');
let tracker, landmarks;

async function initialize(options) {
  tracker = new self.Holistic({locateFile:file => '/vision/holistic/' + file});
  // The preview already displays the local stream. Skip the extra GPU readback.
  delete tracker.h.h.listeners[0].outs.image;
  tracker.setOptions({...options, useCpuInference:true});
  tracker.onResults(({image,faceLandmarks,poseLandmarks,leftHandLandmarks,rightHandLandmarks}) => {
    image?.close?.();
    landmarks = {faceLandmarks,poseLandmarks,leftHandLandmarks,rightHandLandmarks};
  });
  await tracker.initialize();
  if (!tracker.h.K) throw Error('WebGL 2 ishlamayapti.');
}

self.onmessage = async ({data:{image,options,reset,useLite}}) => {
  try {
    if (options) {
      await initialize(options);
      self.postMessage({value:true});
    } else {
      if (useLite) tracker.setOptions({modelComplexity:0});
      if (reset) tracker.reset();
      landmarks = null;
      await tracker.send({image});
      self.postMessage({value:landmarks || {}});
    }
  } catch (error) {
    self.postMessage({error:error.message || 'Kadr tahlil qilinmadi.'});
  } finally {
    image?.close();
  }
};
