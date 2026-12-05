/**
 * Low-latency Web Audio API AudioWorkletProcessor that captures microphone input
 * and emits exact 100ms chunks of mono 16-bit little-endian PCM at 16,000 Hz
 * (1,600 samples = 3,200 bytes per frame), matching Gemini 4 Live and
 * Gemini 4 Live Translate recommended streaming latency settings.
 *
 * Includes linear resampling when the browser's AudioContext runs at a native
 * hardware rate other than 16kHz (e.g., 44.1kHz or 48kHz).
 */
class Pcm16kChunkProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetSampleRate = opts.targetSampleRate || 16000;
    this.chunkDurationMs = opts.chunkDurationMs || 100;
    this.chunkSamples = Math.round((this.targetSampleRate * this.chunkDurationMs) / 1000); // 1600 samples @ 16kHz
    this.buffer = new Int16Array(this.chunkSamples);
    this.offset = 0;
    this.resampleCursor = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channelData = input[0];
    const ratio = sampleRate / this.targetSampleRate;

    if (Math.abs(ratio - 1) < 0.001) {
      for (let i = 0; i < channelData.length; i++) {
        this._pushSample(channelData[i]);
      }
    } else {
      // Linear interpolation resampling from hardware sampleRate -> 16kHz
      let cursor = this.resampleCursor;
      while (cursor < channelData.length) {
        const idx = Math.floor(cursor);
        const frac = cursor - idx;
        const s0 = channelData[idx];
        const s1 = idx + 1 < channelData.length ? channelData[idx + 1] : s0;
        this._pushSample(s0 + (s1 - s0) * frac);
        cursor += ratio;
      }
      this.resampleCursor = cursor - channelData.length;
    }

    return true;
  }

  _pushSample(floatSample) {
    const clamped = Math.max(-1, Math.min(1, floatSample));
    this.buffer[this.offset++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;

    if (this.offset >= this.chunkSamples) {
      // Compute RMS amplitude for live mic metering
      let sumSq = 0;
      for (let i = 0; i < this.chunkSamples; i++) {
        const norm = this.buffer[i] / 32768;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / this.chunkSamples);

      const out = this.buffer.slice(0);
      this.port.postMessage({ pcmBuffer: out.buffer, rms }, [out.buffer]);
      this.offset = 0;
    }
  }
}

registerProcessor('pcm-16k-chunk-processor', Pcm16kChunkProcessor);
