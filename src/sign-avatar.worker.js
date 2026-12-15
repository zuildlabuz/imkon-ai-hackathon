import {createAvatar} from './sign-avatar.js';

let avatar, motion;
self.onmessage = async ({data}) => {
  try {
    if (data.canvas) {
      data.canvas.addEventListener('webglcontextlost',()=>self.postMessage('failed'));
      avatar = await createAvatar(data.canvas,new AbortController().signal);
      avatar.resize(data.size);
    } else if (data.size) {
      avatar.resize(data.size);
    } else {
      if (data.motion !== undefined) motion=data.motion;
      avatar.draw(motion,data.time,data.blend);
    }
    self.postMessage('ready');
  } catch {
    self.postMessage('failed');
  }
};
