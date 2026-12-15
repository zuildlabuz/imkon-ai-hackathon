// getUserMedia, AudioContext.resume and some media decoders ignore AbortSignal.
// Bound the caller's wait as well as cancelling work that does support signals.
export async function withDeadline(run, signal, milliseconds, message) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  const timeout = setTimeout(() => controller.abort(new Error(message)), milliseconds);
  signal?.addEventListener('abort', cancel, {once:true});
  const interrupted = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once:true});
  });
  try {
    return await Promise.race([run(controller.signal), interrupted]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}
