// One policy for the camera, model worker and offline replay. These are
// operating points, not estimates of accuracy on an unseen signer.
export const policy = Object.freeze({
  version: 'uzsl-review-v1',
  width: 640, height: 480, fps: 30,
  samples: 8, duration: 400, window: 2400, stride: 1200,
  release: 320, rest: 520, liveRelease: 220, liveRest: 310, maxGap: 500,
  model: .85, margin: .25, automatic: .95,
  distance: .12, separation: .025, dictionaryOnly: .09,
  review: .80, pairMass: .90, pairMinimum: .25, alternate: .10, choices: 3,
  lag: 1200, timeout: 2200,
});
