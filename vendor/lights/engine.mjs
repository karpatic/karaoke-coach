// A single isolated instance uses the board parser, scene compositor and output limiter.
export async function createRenderer(bytes) {
  const unavailable = () => 8; // WASI EBADF. No files or console are attached.
  const { instance } = await WebAssembly.instantiate(bytes, {
    wasi_snapshot_preview1: {fd_close: unavailable, fd_seek: unavailable, fd_write: unavailable}
  });
  const api = instance.exports;
  api._initialize();
  const encoder = new TextEncoder();
  function frame(ms, payload) {
    let size = 0;
    if (payload) {
      const command = encoder.encode(JSON.stringify(payload));
      size = command.length;
      if (size > 512) throw Error('Preview command exceeds 512 bytes.');
      new Uint8Array(api.memory.buffer, api.lights_input(), size).set(command);
    }
    const count = api.lights_frame(ms, size);
    if (count < 1 || count > 1000) throw Error('The renderer rejected the current settings.');
    // This view is valid until the next render call.
    return new Uint32Array(api.memory.buffer, api.lights_output(), count);
  }
  frame.interval = api.lights_interval;
  return frame;
}
