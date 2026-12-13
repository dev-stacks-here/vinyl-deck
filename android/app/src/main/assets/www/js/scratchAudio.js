/**
 * Web Audio reverse-playback and speed-matched vinyl scratch engine.
 * Decodes the active track into an AudioBuffer so counter-clockwise rotation
 * plays audio in reverse (rewinding) and scratching plays at the exact disc speed.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ScratchAudioModule = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  class ScratchAudioEngine {
    constructor(audioElement, equalizer) {
      this.audioElement = audioElement;
      this.equalizer = equalizer;

      this.ctx = null;
      this.processor = null;
      this.buffer = null;
      this.channels = [];

      this.active = false;
      this.mode = 'grab'; // 'grab' | 'coast'
      this.samplePos = 0;
      this.targetTimeSec = 0;
      this.coastRate = 0;
      this.smoothedRate = 0;
      this.loop = false;
      this.loadGen = 0;
    }

    ensureProcessor() {
      const ctx = this.equalizer.getContext();
      if (!ctx) return false;
      this.ctx = ctx;

      if (!this.processor) {
        const node = ctx.createScriptProcessor(1024, 1, 2);
        node.onaudioprocess = (event) => this.processAudio(event);
        const dest = this.equalizer.getInputNode() || ctx.destination;
        node.connect(dest);
        this.processor = node;
      }
      return true;
    }

    clearBuffer() {
      this.loadGen++;
      this.buffer = null;
      this.channels = [];
      this.active = false;
      this.smoothedRate = 0;
    }

    isReady() {
      return Boolean(this.buffer && this.channels.length > 0);
    }

    async loadArrayBuffer(rawBuffer) {
      const gen = ++this.loadGen;
      this.buffer = null;
      this.channels = [];
      this.active = false;
      this.smoothedRate = 0;

      if (!rawBuffer || rawBuffer.byteLength === 0) return false;
      if (!this.ensureProcessor()) return false;

      try {
        const copy = rawBuffer.slice(0);
        const decoded = await this.ctx.decodeAudioData(copy);
        if (gen !== this.loadGen) return false;

        this.buffer = decoded;
        this.channels = [];
        for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
          this.channels.push(decoded.getChannelData(ch));
        }
        return true;
      } catch (_) {
        return false;
      }
    }

    start(startTimeSec, mode = 'grab') {
      if (!this.isReady()) return false;
      this.ensureProcessor();
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }

      const len = this.buffer.length;
      const sr = this.buffer.sampleRate;
      this.samplePos = clamp(startTimeSec * sr, 0, Math.max(0, len - 1));
      this.targetTimeSec = startTimeSec;
      this.mode = mode;
      if (!this.active) {
        this.smoothedRate = mode === 'coast' ? this.coastRate : 0;
      }
      this.active = true;
      return true;
    }

    update(targetTimeSec, coastRate, mode = 'grab') {
      this.targetTimeSec = targetTimeSec;
      this.coastRate = coastRate;
      this.mode = mode;
    }

    stop() {
      this.active = false;
      this.smoothedRate = 0;
      return this.getCurrentTime();
    }

    getCurrentTime() {
      if (!this.buffer) return this.targetTimeSec;
      return clamp(
        this.samplePos / this.buffer.sampleRate,
        0,
        this.buffer.duration
      );
    }

    processAudio(event) {
      const outL = event.outputBuffer.getChannelData(0);
      const outR = event.outputBuffer.getChannelData(1);
      const outLen = outL.length;

      if (!this.active || !this.buffer || this.channels.length === 0) {
        outL.fill(0);
        outR.fill(0);
        return;
      }

      const ch0 = this.channels[0];
      const ch1 = this.channels.length > 1 ? this.channels[1] : ch0;
      const bufLen = this.buffer.length;
      const bufRate = this.buffer.sampleRate;
      const ctxRate = this.ctx ? this.ctx.sampleRate : bufRate;
      const rateScale = bufRate / ctxRate;

      const vol = this.audioElement.muted ? 0 : this.audioElement.volume;
      const targetSample = clamp(this.targetTimeSec * bufRate, 0, bufLen - 1);

      let desiredRate = 0;
      if (this.mode === 'grab') {
        let diff = targetSample - this.samplePos;
        if (this.loop && bufLen > 0) {
          if (diff > bufLen * 0.5) diff -= bufLen;
          if (diff < -bufLen * 0.5) diff += bufLen;
        }
        const chunkBufSamples = Math.max(1, outLen * rateScale);
        desiredRate = clamp(diff / (chunkBufSamples * 1.15), -10, 10);
        if (Math.abs(diff) < 6 && Math.abs(this.smoothedRate) < 0.03) {
          desiredRate = 0;
        }
      } else {
        desiredRate = clamp(this.coastRate, -10, 10);
        // Gentle phase alignment to keep timeline and buffer synced during coast
        const drift = targetSample - this.samplePos;
        if (Math.abs(drift) > bufRate * 0.08 && Math.abs(drift) < bufRate * 2.0) {
          desiredRate = clamp(desiredRate + (drift / bufRate) * 0.6, -10, 10);
        }
      }

      for (let i = 0; i < outLen; i++) {
        this.smoothedRate += (desiredRate - this.smoothedRate) * 0.02;
        const absRate = Math.abs(this.smoothedRate);

        if (absRate < 0.004 || vol <= 0) {
          outL[i] = 0;
          outR[i] = 0;
          continue;
        }

        this.samplePos += this.smoothedRate * rateScale;

        if (this.loop) {
          if (this.samplePos >= bufLen) this.samplePos %= bufLen;
          if (this.samplePos < 0) {
            this.samplePos = ((this.samplePos % bufLen) + bufLen) % bufLen;
          }
        } else {
          if (this.samplePos <= 0) {
            this.samplePos = 0;
            outL[i] = 0;
            outR[i] = 0;
            continue;
          }
          if (this.samplePos >= bufLen - 1) {
            this.samplePos = bufLen - 1;
            outL[i] = 0;
            outR[i] = 0;
            continue;
          }
        }

        const idx0 = Math.floor(this.samplePos);
        const idx1 = idx0 + 1 < bufLen ? idx0 + 1 : this.loop ? 0 : idx0;
        const frac = this.samplePos - idx0;

        const env = absRate < 0.35 ? absRate / 0.35 : 1.0;
        const gain = vol * env;

        outL[i] = (ch0[idx0] + (ch0[idx1] - ch0[idx0]) * frac) * gain;
        outR[i] = (ch1[idx0] + (ch1[idx1] - ch1[idx0]) * frac) * gain;
      }
    }
  }

  return {
    ScratchAudioEngine
  };
}));
