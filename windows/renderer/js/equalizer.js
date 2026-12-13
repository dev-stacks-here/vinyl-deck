/**
 * 10-Band Graphic Audio Equaliser built on the Web Audio API.
 * Works in browser and exports band/preset helpers for Node.js verification.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AudioEqualizerModule = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BANDS = [
    { freq: 31, label: '31', type: 'lowshelf' },
    { freq: 62, label: '62', type: 'peaking' },
    { freq: 125, label: '125', type: 'peaking' },
    { freq: 250, label: '250', type: 'peaking' },
    { freq: 500, label: '500', type: 'peaking' },
    { freq: 1000, label: '1K', type: 'peaking' },
    { freq: 2000, label: '2K', type: 'peaking' },
    { freq: 4000, label: '4K', type: 'peaking' },
    { freq: 8000, label: '8K', type: 'peaking' },
    { freq: 16000, label: '16K', type: 'highshelf' }
  ];

  const MIN_DB = -12;
  const MAX_DB = 12;

  const PRESETS = {
    flat: {
      name: 'Flat',
      gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    },
    vinyl: {
      name: 'Vinyl Warmth',
      gains: [3.5, 3, 2, 1, 0, -0.5, -1, 0.5, 2, 1.5]
    },
    bass: {
      name: 'Bass Boost',
      gains: [7, 6, 4.5, 2.5, 0.5, 0, 0, 0, 0.5, 1]
    },
    vocal: {
      name: 'Vocal Clear',
      gains: [-2, -1.5, -0.5, 1.5, 3.5, 4.5, 4, 2.5, 1, 0]
    },
    rock: {
      name: 'Rock',
      gains: [4.5, 3.5, 2, -0.5, -1.5, -0.5, 2, 3.5, 4.5, 4]
    },
    electronic: {
      name: 'Electronic',
      gains: [5.5, 4.5, 2, 0, -1.5, 1, 2.5, 4, 5, 5.5]
    },
    treble: {
      name: 'Treble Boost',
      gains: [0, 0, 0, 0, 0.5, 1.5, 3, 5, 6.5, 7]
    },
    acoustic: {
      name: 'Acoustic',
      gains: [2.5, 2, 1.5, 0.5, 1, 1.5, 2.5, 3, 2.5, 1.5]
    }
  };

  function clampDb(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.max(MIN_DB, Math.min(MAX_DB, n));
  }

  class AudioEqualizer {
    constructor(audioElement) {
      this.audioElement = audioElement;
      this.gains = new Array(BANDS.length).fill(0);
      this.enabled = true;
      this.activePreset = 'flat';

      this.ctx = null;
      this.sourceNode = null;
      this.filters = [];
      this.isConnected = false;
    }

    ensureConnected() {
      if (this.isConnected || !this.audioElement) return;
      const AudioCtx =
        typeof window !== 'undefined' &&
        (window.AudioContext || window.webkitAudioContext);
      if (!AudioCtx) return;

      try {
        this.ctx = new AudioCtx();
        this.sourceNode = this.ctx.createMediaElementSource(this.audioElement);

        this.filters = BANDS.map((band) => {
          const filter = this.ctx.createBiquadFilter();
          filter.type = band.type;
          filter.frequency.value = band.freq;
          if (band.type === 'peaking') {
            filter.Q.value = 1.414;
          }
          filter.gain.value = 0;
          return filter;
        });

        let prevNode = this.sourceNode;
        for (const filter of this.filters) {
          prevNode.connect(filter);
          prevNode = filter;
        }
        prevNode.connect(this.ctx.destination);

        this.isConnected = true;
        this.syncFilters(true);
      } catch (_) {
        // Leave native <audio> playback intact if Web Audio connection fails
      }
    }

    async resume() {
      this.ensureConnected();
      if (this.ctx && this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch (_) {}
      }
    }

    getContext() {
      this.ensureConnected();
      if (!this.ctx && typeof window !== 'undefined') {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          try {
            this.ctx = new AudioCtx();
          } catch (_) {}
        }
      }
      return this.ctx;
    }

    getInputNode() {
      this.ensureConnected();
      if (this.filters.length > 0) return this.filters[0];
      return this.ctx ? this.ctx.destination : null;
    }

    syncFilters(immediate = false) {
      if (!this.isConnected || !this.ctx) return;
      const now = this.ctx.currentTime;
      for (let i = 0; i < this.filters.length; i++) {
        const targetGain = this.enabled ? this.gains[i] : 0;
        const param = this.filters[i].gain;
        if (immediate) {
          param.setValueAtTime(targetGain, now);
        } else {
          param.setTargetAtTime(targetGain, now, 0.015);
        }
      }
    }

    setBandGain(index, dbValue) {
      if (index < 0 || index >= BANDS.length) return;
      this.gains[index] = clampDb(dbValue);
      this.activePreset = 'custom';
      this.syncFilters(false);
    }

    setAllGains(gainsArray, presetKey = 'custom') {
      if (!Array.isArray(gainsArray) || gainsArray.length !== BANDS.length) return;
      for (let i = 0; i < BANDS.length; i++) {
        this.gains[i] = clampDb(gainsArray[i]);
      }
      this.activePreset = presetKey;
      this.syncFilters(false);
    }

    applyPreset(presetKey) {
      const preset = PRESETS[presetKey];
      if (!preset) return false;
      this.setAllGains(preset.gains, presetKey);
      return true;
    }

    setEnabled(enabled) {
      this.enabled = Boolean(enabled);
      this.syncFilters(false);
    }

    reset() {
      this.applyPreset('flat');
    }

    hasNonFlatGain() {
      return this.enabled && this.gains.some((g) => Math.abs(g) > 0.05);
    }
  }

  return {
    BANDS,
    MIN_DB,
    MAX_DB,
    PRESETS,
    clampDb,
    AudioEqualizer
  };
}));
