/* global AudioWorkletProcessor, registerProcessor */
/**
 * Eave AudioWorkletProcessor ("eave-vad-capture")
 * Batches 128-sample Web Audio render quanta off the UI thread into 2048-sample mono chunks
 * (~42 ms @ 48 kHz) and transfers ownership cleanly back to the renderer for RMS/VAD gating.
 */
class EaveVadCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSize = 2048;
    this.buffer = new Float32Array(this.chunkSize);
    this.offset = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input || input.length === 0) return true;

    let readIndex = 0;
    while (readIndex < input.length) {
      const copyCount = Math.min(input.length - readIndex, this.chunkSize - this.offset);
      this.buffer.set(input.subarray(readIndex, readIndex + copyCount), this.offset);
      this.offset += copyCount;
      readIndex += copyCount;

      if (this.offset >= this.chunkSize) {
        const chunk = this.buffer;
        this.port.postMessage({ chunk }, [chunk.buffer]);
        this.buffer = new Float32Array(this.chunkSize);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("eave-vad-capture", EaveVadCaptureProcessor);
