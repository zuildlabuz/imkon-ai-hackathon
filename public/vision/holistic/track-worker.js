// Holistic's classic scripts expect their data and WASM relative to this worker.
importScripts('holistic-worker.js');
let tracker, landmarks, settings;

async function initialize(options) {
  settings={useCpuInference:true,...options};
  tracker = new self.Holistic({locateFile:file => '/vision/holistic/' + file});
  // The preview already displays the local stream. Skip the extra GPU readback.
  delete tracker.h.h.listeners[0].outs.image;
  tracker.setOptions(settings);
  tracker.onResults(({image,faceLandmarks,poseLandmarks,leftHandLandmarks,rightHandLandmarks}) => {
    image?.close?.();
    landmarks = {faceLandmarks,poseLandmarks,leftHandLandmarks,rightHandLandmarks};
  });
  await tracker.initialize();
  if (!tracker.h.K) throw Error('WebGL 2 ishlamayapti.');
}

// Some browsers advertise WebGL2 but cannot compile or run all shaders.
// Retry on a fresh CPU graph once; never loop if the CPU path also fails.
async function cpuFallback(error) {
  if(!settings || settings.useCpuInference)throw error;
  try { await tracker?.close(); } catch {}
  await initialize({...settings,useCpuInference:true});
}

self.onmessage = async ({data:{image,options,reset,useLite}}) => {
  try {
    if (options) {
      try { await initialize(options); } catch(error) { await cpuFallback(error); }
      self.postMessage({value:true});
    } else {
      if (useLite) tracker.setOptions({modelComplexity:0});
      if (reset) tracker.reset();
      landmarks = null;
      try { await tracker.send({image}); }
      catch(error){
        await cpuFallback(error);
        landmarks=null;
        await tracker.send({image});
      }
      if(landmarks)landmarks.delegate=settings.useCpuInference?'CPU':'GPU';
      self.postMessage({value:landmarks || {}});
    }
  } catch (error) {
    self.postMessage({error:error.message || 'Kadr tahlil qilinmadi.'});
  } finally {
    image?.close();
  }
};
