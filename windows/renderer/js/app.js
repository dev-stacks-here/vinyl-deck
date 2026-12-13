(function () {
  'use strict';

  const {
    CONSTANTS,
    clamp,
    progressToArmAngle,
    armAngleToProgress,
    isArmOnRecord,
    pointerToArmAngle,
    PlatterPhysics
  } = window.TurntablePhysics;

  const {
    BANDS: EQ_BANDS,
    MIN_DB: EQ_MIN_DB,
    MAX_DB: EQ_MAX_DB,
    AudioEqualizer
  } = window.AudioEqualizerModule;

  const { ScratchAudioEngine } = window.ScratchAudioModule;

  // DOM Elements
  const appShell = document.getElementById('appShell');
  const workspaceLayout = document.getElementById('workspaceLayout');
  const layoutSwitch = document.getElementById('layoutSwitch');
  const openFolderBtn = document.getElementById('openFolderBtn');
  const emptyOpenBtn = document.getElementById('emptyOpenBtn');
  const demoBtn = document.getElementById('demoBtn');
  const emptyDemoBtn = document.getElementById('emptyDemoBtn');
  const folderInput = document.getElementById('folderInput');
  const folderBadge = document.getElementById('folderBadge');
  const folderLabel = document.getElementById('folderLabel');

  const powerLed = document.getElementById('powerLed');
  const statusPill = document.getElementById('statusPill');
  const rpmReadout = document.getElementById('rpmReadout');
  const speedControl = document.getElementById('speedControl');
  const speedSlider = document.getElementById('speedSlider');
  const speedResetBtn = document.getElementById('speedResetBtn');
  const vinylPitchBtn = document.getElementById('vinylPitchBtn');

  const turntableStage = document.getElementById('turntableStage');
  const platterDropZone = document.getElementById('platterDropZone');
  const turntableDisc = document.getElementById('turntableDisc');
  const platterLabel = document.getElementById('platterLabel');
  const platterCoverImg = document.getElementById('platterCoverImg');
  const tonearmGroup = document.getElementById('tonearmGroup');
  const stylusTipLed = document.getElementById('stylusTipLed');

  const nowTitle = document.getElementById('nowTitle');
  const nowArtist = document.getElementById('nowArtist');
  const playPauseBtn = document.getElementById('playPauseBtn');
  const playIcon = document.getElementById('playIcon');
  const pauseIcon = document.getElementById('pauseIcon');
  const prevBtn = document.getElementById('prevBtn');
  const nextBtn = document.getElementById('nextBtn');
  const loopBtn = document.getElementById('loopBtn');
  const muteBtn = document.getElementById('muteBtn');
  const volumeSlider = document.getElementById('volumeSlider');
  const volWave1 = document.getElementById('volWave1');
  const volWave2 = document.getElementById('volWave2');

  const ytTimeline = document.getElementById('ytTimeline');
  const ytTooltip = document.getElementById('ytTooltip');
  const ytHoverFill = document.getElementById('ytHoverFill');
  const ytProgressFill = document.getElementById('ytProgressFill');
  const ytThumb = document.getElementById('ytThumb');
  const currentTimeLabel = document.getElementById('currentTimeLabel');
  const durationLabel = document.getElementById('durationLabel');

  const searchInput = document.getElementById('searchInput');
  const trackCountLabel = document.getElementById('trackCountLabel');
  const emptyCrate = document.getElementById('emptyCrate');
  const vinylGrid = document.getElementById('vinylGrid');

  const dragVinylGhost = document.getElementById('dragVinylGhost');
  const dragGhostImg = document.getElementById('dragGhostImg');
  const windowDropOverlay = document.getElementById('windowDropOverlay');

  // EQ DOM Elements
  const eqToggleBtn = document.getElementById('eqToggleBtn');
  const eqPanel = document.getElementById('eqPanel');
  const eqPowerBtn = document.getElementById('eqPowerBtn');
  const eqPowerLabel = document.getElementById('eqPowerLabel');
  const eqPresetSelect = document.getElementById('eqPresetSelect');
  const eqResetBtn = document.getElementById('eqResetBtn');
  const eqBandsGrid = document.getElementById('eqBandsGrid');
  const eqCurvePath = document.getElementById('eqCurvePath');
  const eqCurveArea = document.getElementById('eqCurveArea');

  // State
  const physics = new PlatterPhysics();
  const audio = new Audio();
  audio.preload = 'metadata';
  audio.volume = parseFloat(volumeSlider.value) || 0.85;
  const equalizer = new AudioEqualizer(audio);
  const scratchAudio = new ScratchAudioEngine(audio, equalizer);

  let tracks = [];
  let filteredIndices = [];
  let currentTrackIndex = -1;
  let isPlaying = false;
  let isLooping = false;
  let playbackSpeed = 1.0;
  let vinylPitchEnabled = false;
  let virtualTime = 0;

  function applyAudioPitchSetting() {
    const preserve = !vinylPitchEnabled;
    if ('preservesPitch' in audio) audio.preservesPitch = preserve;
    if ('mozPreservesPitch' in audio) audio.mozPreservesPitch = preserve;
    if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = preserve;
  }
  applyAudioPitchSetting();
  let trackDuration = 0;
  let isTimelineDragging = false;
  let lastAudioSyncMs = 0;
  let audioTemporarilyPausedForScrub = false;
  let lastSavedVolume = audio.volume;
  let folderLoadGeneration = 0;

  // Shelf Drag-to-Turntable state
  let shelfDrag = null;
  let lastDragClientX = 0;
  let lastDragClientY = 0;

  function wrapOrClampTime(timeSec, dur) {
    if (dur <= 0) return 0;
    if (isLooping) {
      return ((timeSec % dur) + dur) % dur;
    }
    return clamp(timeSec, 0, dur);
  }

  // Formatting Helper
  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const total = Math.floor(sec);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const secStr = secs < 10 ? '0' + secs : '' + secs;
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' + mins : mins}:${secStr}`;
    }
    return `${mins}:${secStr}`;
  }

  function clientToStage(clientX, clientY) {
    const rect = turntableStage.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * CONSTANTS.STAGE_WIDTH,
      y: ((clientY - rect.top) / rect.height) * CONSTANTS.STAGE_HEIGHT
    };
  }

  function isPointOverTurntable(clientX, clientY) {
    const rect = platterDropZone.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const r = Math.max(rect.width, rect.height) * 0.56;
    return Math.hypot(clientX - cx, clientY - cy) <= r;
  }

  // Cleanup Object URLs when loading a new folder
  function clearTracks() {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    isPlaying = false;
    currentTrackIndex = -1;
    virtualTime = 0;
    trackDuration = 0;
    physics.targetArmAngle = CONSTANTS.ARM_REST_ANGLE;

    for (const t of tracks) {
      if (t.isObjectCover && t.coverUrl) URL.revokeObjectURL(t.coverUrl);
      if (t.isObjectAudio && t.audioUrl) URL.revokeObjectURL(t.audioUrl);
    }
    tracks = [];
    filteredIndices = [];
    updatePlatterVisuals(null);
    updateTransportUI();
    updateTimelineUI(0, 0);
  }

  function updatePlatterVisuals(track) {
    if (!track) {
      platterLabel.classList.remove('has-cover');
      platterCoverImg.removeAttribute('src');
      nowTitle.textContent = 'No Vinyl Loaded';
      nowArtist.textContent = 'Open a folder of MP3s or drag a vinyl below';
      return;
    }
    platterCoverImg.src = track.coverUrl;
    platterLabel.classList.add('has-cover');
    nowTitle.textContent = track.title;
    nowArtist.textContent = track.album
      ? `${track.artist} — ${track.album}`
      : track.artist;
  }

  function updateTransportUI() {
    playIcon.hidden = isPlaying;
    pauseIcon.hidden = !isPlaying;
    powerLed.classList.toggle('active', isPlaying);
    stylusTipLed.setAttribute('fill', isPlaying ? '#ff4757' : '#6c7587');

    // Update active/spinning state on 3-per-row shelf cards
    const cards = vinylGrid.querySelectorAll('.vinyl-card');
    cards.forEach((card) => {
      const idx = Number(card.dataset.index);
      const isCurrent = idx === currentTrackIndex;
      card.classList.toggle('active', isCurrent);
      card.classList.toggle('spinning', isCurrent && isPlaying);
      const badge = card.querySelector('.vinyl-card-badge');
      if (badge) {
        badge.hidden = !isCurrent;
        badge.textContent = isPlaying ? 'PLAYING' : 'ON DECK';
      }
    });
  }

  function updateTimelineUI(timeSec, durSec) {
    const dur = Number.isFinite(durSec) && durSec > 0 ? durSec : 0;
    const t = dur > 0 ? clamp(timeSec, 0, dur) : 0;
    const pct = dur > 0 ? (t / dur) * 100 : 0;

    ytProgressFill.style.width = `${pct}%`;
    ytThumb.style.left = `${pct}%`;
    ytTimeline.setAttribute('aria-valuenow', String(Math.round(pct)));
    currentTimeLabel.textContent = formatTime(t);
    durationLabel.textContent = formatTime(dur);
  }

  async function decodeTrackForScratch(track) {
    try {
      let buf = null;
      if (track.diskPath && window.vinylDesktop && window.vinylDesktop.readAudioFileBytes) {
        const bytes = await window.vinylDesktop.readAudioFileBytes(track.diskPath);
        if (bytes && bytes.buffer) {
          buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        }
      } else if (track.file) {
        buf = await track.file.arrayBuffer();
      } else if (track.audioUrl) {
        const res = await fetch(track.audioUrl);
        if (res.ok) buf = await res.arrayBuffer();
      }
      if (buf && tracks[currentTrackIndex] === track) {
        await scratchAudio.loadArrayBuffer(buf);
      }
    } catch (_) {}
  }

  // Load & optionally play a track by index
  async function loadTrack(index, autoPlay = true) {
    if (index < 0 || index >= tracks.length) return;
    const track = tracks[index];

    if (!track.audioUrl && track.file) {
      track.audioUrl = URL.createObjectURL(track.file);
      track.isObjectAudio = true;
    }

    currentTrackIndex = index;
    virtualTime = 0;
    trackDuration = track.duration || 0;
    audioTemporarilyPausedForScrub = false;

    scratchAudio.clearBuffer();
    audio.pause();
    audio.playbackRate = playbackSpeed;
    audio.loop = isLooping;
    audio.src = track.audioUrl;
    audio.load();
    applyAudioPitchSetting();

    updatePlatterVisuals(track);
    updateTimelineUI(0, trackDuration);

    decodeTrackForScratch(track);

    if (autoPlay) {
      await startPlayback();
    } else {
      isPlaying = false;
      physics.targetArmAngle = CONSTANTS.ARM_REST_ANGLE;
      updateTransportUI();
    }
  }

  async function startPlayback() {
    if (currentTrackIndex === -1) {
      if (tracks.length > 0) {
        await loadTrack(0, true);
      }
      return;
    }
    isPlaying = true;
    audioTemporarilyPausedForScrub = false;
    const progress = trackDuration > 0 ? virtualTime / trackDuration : 0;
    physics.targetArmAngle = progressToArmAngle(progress);
    updateTransportUI();

    try {
      await equalizer.resume();
      applyAudioPitchSetting();
      if (Math.abs(audio.currentTime - virtualTime) > 0.25) {
        audio.currentTime = virtualTime;
      }
      await audio.play();
    } catch (_) {
      // Browser autoplay restriction or aborted load
    }
  }

  function pausePlayback(parkArm = true) {
    isPlaying = false;
    audioTemporarilyPausedForScrub = false;
    scratchAudio.stop();
    audio.pause();
    if (parkArm) {
      physics.targetArmAngle = CONSTANTS.ARM_REST_ANGLE;
    }
    updateTransportUI();
  }

  function togglePlayPause() {
    if (isPlaying) {
      pausePlayback(true);
    } else {
      startPlayback();
    }
  }

  function seekToTime(newTimeSec, syncAudioNow = true) {
    if (currentTrackIndex === -1) return;
    const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;
    if (dur <= 0) return;
    virtualTime = clamp(newTimeSec, 0, dur);

    if (syncAudioNow && Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = virtualTime;
    }
    if (isPlaying && !physics.isDraggingArm) {
      physics.targetArmAngle = progressToArmAngle(virtualTime / dur);
    }
    updateTimelineUI(virtualTime, dur);
  }

  // Audio Element Events
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      trackDuration = audio.duration;
      if (tracks[currentTrackIndex]) {
        tracks[currentTrackIndex].duration = trackDuration;
      }
      updateTimelineUI(virtualTime, trackDuration);
    }
  });

  audio.addEventListener('ended', () => {
    if (isLooping) {
      virtualTime = 0;
      audio.currentTime = 0;
      audio.play().catch(() => {});
      updateTimelineUI(0, trackDuration);
      return;
    }
    if (tracks.length > 1) {
      const nextIdx = (currentTrackIndex + 1) % tracks.length;
      loadTrack(nextIdx, true);
    } else {
      virtualTime = 0;
      pausePlayback(true);
      updateTimelineUI(0, trackDuration);
    }
  });

  // --- Tonearm Drag Interaction (Play/Pause + Fast Sideways Seek) ---
  tonearmGroup.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    tonearmGroup.classList.add('dragging');
    tonearmGroup.setPointerCapture(e.pointerId);
    physics.isDraggingArm = true;
    handleTonearmMove(e.clientX, e.clientY);
  });

  tonearmGroup.addEventListener('pointermove', (e) => {
    if (!physics.isDraggingArm) return;
    handleTonearmMove(e.clientX, e.clientY);
  });

  function handleTonearmMove(clientX, clientY) {
    const pt = clientToStage(clientX, clientY);
    const angle = pointerToArmAngle(pt.x, pt.y);
    physics.armAngle = angle;
    physics.targetArmAngle = angle;

    const onRecord = isArmOnRecord(angle);
    if (onRecord) {
      if (currentTrackIndex === -1 && tracks.length > 0) {
        loadTrack(0, true);
        return;
      }
      if (!isPlaying && currentTrackIndex !== -1) {
        isPlaying = true;
        updateTransportUI();
        equalizer.resume().then(() => audio.play().catch(() => {}));
      }
      const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;
      if (dur > 0) {
        const progress = armAngleToProgress(angle);
        const targetSec = progress * dur;
        virtualTime = targetSec;
        const now = performance.now();
        if (now - lastAudioSyncMs > 45) {
          audio.currentTime = targetSec;
          lastAudioSyncMs = now;
        }
        updateTimelineUI(targetSec, dur);
      }
    } else {
      if (isPlaying) {
        pausePlayback(false);
      }
    }
  }

  function finishTonearmDrag(e) {
    if (!physics.isDraggingArm) return;
    physics.isDraggingArm = false;
    tonearmGroup.classList.remove('dragging');
    try {
      tonearmGroup.releasePointerCapture(e.pointerId);
    } catch (_) {}

    if (isArmOnRecord(physics.armAngle) && currentTrackIndex !== -1) {
      const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;
      if (dur > 0) {
        const targetSec = armAngleToProgress(physics.armAngle) * dur;
        seekToTime(targetSec, true);
      }
      if (!isPlaying) {
        startPlayback();
      }
    } else {
      pausePlayback(true);
    }
  }

  tonearmGroup.addEventListener('pointerup', finishTonearmDrag);
  tonearmGroup.addEventListener('pointercancel', finishTonearmDrag);

  // --- Vinyl Disc Grab / Spin / Swift Jerk Momentum Interaction ---
  turntableDisc.addEventListener('pointerdown', (e) => {
    if (currentTrackIndex === -1) return;
    e.preventDefault();
    turntableDisc.setPointerCapture(e.pointerId);
    const pt = clientToStage(e.clientX, e.clientY);
    physics.startGrab(pt.x, pt.y, performance.now());
    equalizer.resume();

    // Pause native audio during direct hand-grabbing and hand over to Web Audio scratch/reverse buffer
    if (!audio.paused) {
      audio.pause();
      audioTemporarilyPausedForScrub = true;
    }
    if (scratchAudio.isReady()) {
      scratchAudio.start(virtualTime, 'grab');
    }
  });

  turntableDisc.addEventListener('pointermove', (e) => {
    if (!physics.isGrabbing) return;
    const pt = clientToStage(e.clientX, e.clientY);
    const scrubDelta = physics.moveGrab(pt.x, pt.y, performance.now());
    const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;
    if (dur > 0) {
      virtualTime = wrapOrClampTime(virtualTime + scrubDelta, dur);
      if (scratchAudio.isReady()) {
        if (!scratchAudio.active) scratchAudio.start(virtualTime, 'grab');
        scratchAudio.update(virtualTime, 0, 'grab');
      }
      updateTimelineUI(virtualTime, dur);
      if (isArmOnRecord(physics.armAngle)) {
        physics.targetArmAngle = progressToArmAngle(virtualTime / dur);
      }
    }
  });

  function finishDiscGrab(e) {
    if (!physics.isGrabbing) return;
    physics.endGrab(performance.now());
    try {
      turntableDisc.releasePointerCapture(e.pointerId);
    } catch (_) {}

    if (scratchAudio.active && Math.abs(physics.angularVelocity) > CONSTANTS.VELOCITY_SETTLE_EPSILON) {
      const rate = physics.angularVelocity / CONSTANTS.BASE_DEG_PER_SEC;
      scratchAudio.update(virtualTime, rate, 'coast');
    } else if (scratchAudio.active) {
      virtualTime = scratchAudio.stop();
    }

    const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;
    if (dur > 0 && Number.isFinite(audio.duration)) {
      audio.currentTime = clamp(virtualTime, 0, dur);
    }
  }

  turntableDisc.addEventListener('pointerup', finishDiscGrab);
  turntableDisc.addEventListener('pointercancel', finishDiscGrab);

  // --- YouTube-Style Timeline Dragbar ---
  function getTimelineRatio(clientX) {
    const rect = ytTimeline.getBoundingClientRect();
    return clamp((clientX - rect.left) / rect.width, 0, 1);
  }

  function updateTimelineHover(clientX) {
    const ratio = getTimelineRatio(clientX);
    const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;
    ytHoverFill.style.width = `${ratio * 100}%`;
    ytTooltip.style.left = `${ratio * 100}%`;
    ytTooltip.textContent = formatTime(ratio * dur);
  }

  ytTimeline.addEventListener('pointermove', (e) => {
    updateTimelineHover(e.clientX);
    if (isTimelineDragging) {
      const ratio = getTimelineRatio(e.clientX);
      const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;
      if (dur > 0) {
        virtualTime = ratio * dur;
        updateTimelineUI(virtualTime, dur);
        if (isPlaying && !physics.isDraggingArm) {
          physics.targetArmAngle = progressToArmAngle(ratio);
        }
      }
    }
  });

  ytTimeline.addEventListener('pointerdown', (e) => {
    if (currentTrackIndex === -1) return;
    e.preventDefault();
    isTimelineDragging = true;
    ytTimeline.classList.add('dragging');
    ytTimeline.setPointerCapture(e.pointerId);

    const ratio = getTimelineRatio(e.clientX);
    const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;
    if (dur > 0) {
      virtualTime = ratio * dur;
      updateTimelineUI(virtualTime, dur);
      if (isPlaying) {
        physics.targetArmAngle = progressToArmAngle(ratio);
      }
    }
    updateTimelineHover(e.clientX);
  });

  function finishTimelineDrag(e) {
    if (!isTimelineDragging) return;
    isTimelineDragging = false;
    ytTimeline.classList.remove('dragging');
    try {
      ytTimeline.releasePointerCapture(e.pointerId);
    } catch (_) {}
    seekToTime(virtualTime, true);
  }

  ytTimeline.addEventListener('pointerup', finishTimelineDrag);
  ytTimeline.addEventListener('pointercancel', finishTimelineDrag);

  // --- Transport & Volume Controls ---
  playPauseBtn.addEventListener('click', togglePlayPause);

  prevBtn.addEventListener('click', () => {
    if (tracks.length === 0) return;
    if (virtualTime > 3) {
      seekToTime(0, true);
      return;
    }
    const prevIdx =
      currentTrackIndex <= 0 ? tracks.length - 1 : currentTrackIndex - 1;
    loadTrack(prevIdx, true);
  });

  nextBtn.addEventListener('click', () => {
    if (tracks.length === 0) return;
    const nextIdx = (currentTrackIndex + 1) % tracks.length;
    loadTrack(nextIdx, true);
  });

  // Loop & Turntable Side Shift Controls
  const LOOP_STORAGE_KEY = 'vinylDeck.loop.v1';
  const LAYOUT_STORAGE_KEY = 'vinylDeck.layout.v1';

  function setLooping(enabled) {
    isLooping = Boolean(enabled);
    audio.loop = isLooping;
    scratchAudio.loop = isLooping;
    loopBtn.classList.toggle('active', isLooping);
    loopBtn.setAttribute('aria-pressed', String(isLooping));
    try {
      localStorage.setItem(LOOP_STORAGE_KEY, String(isLooping));
    } catch (_) {}
  }

  loopBtn.addEventListener('click', () => setLooping(!isLooping));

  function setDeckLayout(layout) {
    const valid = layout === 'left' || layout === 'right' ? layout : 'top';
    workspaceLayout.setAttribute('data-layout', valid);
    appShell.classList.toggle('side-layout', valid !== 'top');
    layoutSwitch.querySelectorAll('.layout-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.layout === valid);
    });
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, valid);
    } catch (_) {}
  }

  layoutSwitch.addEventListener('click', (e) => {
    const btn = e.target.closest('.layout-btn');
    if (btn && btn.dataset.layout) {
      setDeckLayout(btn.dataset.layout);
    }
  });

  // Playback Speed & Turntable RPM Control
  const SPEED_STORAGE_KEY = 'vinylDeck.speed.v1';

  function setPlaybackSpeed(speedVal) {
    const clamped = clamp(Math.round(Number(speedVal) * 20) / 20 || 1.0, 0.5, 2.0);
    playbackSpeed = clamped;
    speedSlider.value = String(clamped);
    speedResetBtn.textContent = `${clamped.toFixed(2)}x`;
    if (!physics.isGrabbing && !physics.hasUserMomentum) {
      audio.playbackRate = clamped;
    }
    document.documentElement.style.setProperty(
      '--shelf-spin-duration',
      `${(3.0 / clamped).toFixed(2)}s`
    );
    speedControl.querySelectorAll('.speed-chip').forEach((chip) => {
      const chipVal = parseFloat(chip.dataset.speed);
      chip.classList.toggle('active', Math.abs(chipVal - clamped) < 0.01);
    });
    try {
      localStorage.setItem(SPEED_STORAGE_KEY, String(clamped));
    } catch (_) {}
  }

  speedSlider.addEventListener('input', () => {
    setPlaybackSpeed(parseFloat(speedSlider.value));
  });

  speedResetBtn.addEventListener('click', () => {
    setPlaybackSpeed(1.0);
  });

  speedControl.addEventListener('click', (e) => {
    const chip = e.target.closest('.speed-chip');
    if (chip && chip.dataset.speed) {
      setPlaybackSpeed(parseFloat(chip.dataset.speed));
    }
  });

  // Vinyl Pitch Toggle (OFF = preserves pitch, ON = pitch shifts with speed)
  const VINYL_PITCH_STORAGE_KEY = 'vinylDeck.vinylPitch.v1';

  function setVinylPitch(enabled) {
    vinylPitchEnabled = Boolean(enabled);
    applyAudioPitchSetting();
    if (vinylPitchBtn) {
      vinylPitchBtn.classList.toggle('active', vinylPitchEnabled);
      vinylPitchBtn.setAttribute('aria-pressed', String(vinylPitchEnabled));
      vinylPitchBtn.title = vinylPitchEnabled
        ? 'Vinyl Pitch ON: speed changes shift pitch like analog vinyl. Click to turn OFF.'
        : 'Vinyl Pitch OFF: speed changes keep pitch fixed. Click to turn ON for analog vinyl pitch shift.';
    }
    try {
      localStorage.setItem(VINYL_PITCH_STORAGE_KEY, String(vinylPitchEnabled));
    } catch (_) {}
  }

  if (vinylPitchBtn) {
    vinylPitchBtn.addEventListener('click', () => {
      setVinylPitch(!vinylPitchEnabled);
    });
  }

  function syncVolumeIcons() {
    const muted = audio.muted || audio.volume === 0;
    volWave1.style.opacity = muted ? '0.2' : '1';
    volWave2.style.opacity = muted || audio.volume < 0.45 ? '0.2' : '1';
  }

  volumeSlider.addEventListener('input', () => {
    const val = parseFloat(volumeSlider.value);
    audio.volume = val;
    audio.muted = val === 0;
    if (val > 0) lastSavedVolume = val;
    syncVolumeIcons();
  });

  muteBtn.addEventListener('click', () => {
    if (audio.muted || audio.volume === 0) {
      audio.muted = false;
      audio.volume = lastSavedVolume > 0 ? lastSavedVolume : 0.8;
      volumeSlider.value = String(audio.volume);
    } else {
      lastSavedVolume = audio.volume;
      audio.muted = true;
      volumeSlider.value = '0';
    }
    syncVolumeIcons();
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayPause();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      seekToTime(virtualTime + 5, true);
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      seekToTime(virtualTime - 5, true);
    } else if (e.code === 'KeyL') {
      e.preventDefault();
      setLooping(!isLooping);
    }
  });

  // --- 3-in-a-Row Vinyl Crate Rendering & Click/Drag-to-Turntable ---
  function renderCrate() {
    const query = searchInput.value.trim().toLowerCase();
    filteredIndices = [];
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      if (
        !query ||
        t.title.toLowerCase().includes(query) ||
        t.artist.toLowerCase().includes(query) ||
        t.album.toLowerCase().includes(query)
      ) {
        filteredIndices.push(i);
      }
    }

    trackCountLabel.textContent = `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}`;

    if (tracks.length === 0) {
      emptyCrate.hidden = false;
      vinylGrid.hidden = true;
      vinylGrid.innerHTML = '';
      return;
    }

    emptyCrate.hidden = true;
    vinylGrid.hidden = false;
    vinylGrid.innerHTML = '';

    const frag = document.createDocumentFragment();
    for (const idx of filteredIndices) {
      const t = tracks[idx];
      const card = document.createElement('div');
      card.className = 'vinyl-card';
      card.dataset.index = String(idx);
      card.title = `Click or drag "${t.title}" onto the turntable`;

      const isCurrent = idx === currentTrackIndex;
      if (isCurrent) card.classList.add('active');
      if (isCurrent && isPlaying) card.classList.add('spinning');

      card.innerHTML = `
        <span class="vinyl-card-badge" ${isCurrent ? '' : 'hidden'}>${isPlaying ? 'PLAYING' : 'ON DECK'}</span>
        <div class="shelf-vinyl">
          <div class="vinyl-grooves"></div>
          <div class="vinyl-sheen"></div>
          <div class="vinyl-center-label has-cover">
            <img src="${t.coverUrl}" alt="${escapeHtml(t.title)} cover" draggable="false" />
          </div>
          <div class="vinyl-spindle"></div>
        </div>
        <div class="vinyl-card-info">
          <div class="vinyl-card-title">${escapeHtml(t.title)}</div>
          <div class="vinyl-card-artist">${escapeHtml(t.artist)}</div>
        </div>
      `;

      card.addEventListener('pointerdown', (e) => onShelfCardPointerDown(e, idx, card));
      frag.appendChild(card);
    }

    vinylGrid.appendChild(frag);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  searchInput.addEventListener('input', renderCrate);

  function onShelfCardPointerDown(e, trackIndex, cardEl) {
    if (e.button !== 0) return;
    e.preventDefault();
    cardEl.setPointerCapture(e.pointerId);
    lastDragClientX = e.clientX;
    lastDragClientY = e.clientY;

    shelfDrag = {
      trackIndex,
      pointerId: e.pointerId,
      cardEl,
      startX: e.clientX,
      startY: e.clientY,
      isDragging: false
    };
  }

  window.addEventListener('pointermove', (e) => {
    if (!shelfDrag || e.pointerId !== shelfDrag.pointerId) return;
    lastDragClientX = e.clientX;
    lastDragClientY = e.clientY;
    const dist = Math.hypot(e.clientX - shelfDrag.startX, e.clientY - shelfDrag.startY);

    if (!shelfDrag.isDragging && dist >= 7) {
      shelfDrag.isDragging = true;
      const track = tracks[shelfDrag.trackIndex];
      dragGhostImg.src = track.coverUrl;
      dragVinylGhost.hidden = false;
    }

    if (shelfDrag.isDragging) {
      dragVinylGhost.style.left = `${e.clientX}px`;
      dragVinylGhost.style.top = `${e.clientY}px`;
      const over = isPointOverTurntable(e.clientX, e.clientY);
      platterDropZone.classList.toggle('drop-active', over);
    }
  });

  function finishShelfDrag(e) {
    if (!shelfDrag || e.pointerId !== shelfDrag.pointerId) return;
    const { trackIndex, cardEl, isDragging, pointerId } = shelfDrag;
    shelfDrag = null;

    try {
      cardEl.releasePointerCapture(pointerId);
    } catch (_) {}

    dragVinylGhost.hidden = true;
    platterDropZone.classList.remove('drop-active');

    if (isDragging) {
      if (isPointOverTurntable(e.clientX, e.clientY)) {
        loadTrack(trackIndex, true);
      }
    } else {
      // Normal click on shelf vinyl -> load & play immediately
      loadTrack(trackIndex, true);
    }
  }

  window.addEventListener('pointerup', finishShelfDrag);
  window.addEventListener('pointercancel', finishShelfDrag);

  // --- Folder / File Loading (PC Folder Picker + Drag & Drop) ---
  async function loadMp3Files(fileList, sourceName) {
    const audioFiles = Array.from(fileList)
      .filter((f) => window.ID3Parser.isSupportedAudioFile(f.name, f.type))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    if (audioFiles.length === 0) {
      folderLabel.textContent = 'No supported audio files found';
      folderBadge.classList.remove('loaded');
      return;
    }

    const gen = ++folderLoadGeneration;
    clearTracks();

    folderBadge.classList.add('loaded');
    folderLabel.textContent = `${sourceName} (${audioFiles.length} tracks)`;

    // Create initial placeholders immediately, then enrich with cover art in fast batches
    tracks = audioFiles.map((file, i) => {
      const meta = window.ID3Parser.parseFilenameMeta(file.name);
      return {
        id: i,
        file,
        audioUrl: null,
        isObjectAudio: false,
        title: meta.title,
        artist: meta.artist,
        album: '',
        coverUrl: window.ID3Parser.createFallbackCoverDataUrl(meta.title, meta.artist),
        isObjectCover: false,
        duration: 0
      };
    });

    renderCrate();

    // Parse cover art & tags in batches of 6
    const BATCH = 6;
    for (let start = 0; start < audioFiles.length; start += BATCH) {
      if (gen !== folderLoadGeneration) return;
      const slice = audioFiles.slice(start, start + BATCH);
      const parsedBatch = await Promise.all(
        slice.map((file) => window.ID3Parser.parseFile(file))
      );
      if (gen !== folderLoadGeneration) return;

      for (let j = 0; j < parsedBatch.length; j++) {
        const idx = start + j;
        const p = parsedBatch[j];
        tracks[idx].title = p.title;
        tracks[idx].artist = p.artist;
        tracks[idx].album = p.album;
        tracks[idx].coverUrl = p.coverUrl;
        tracks[idx].isObjectCover = p.hasEmbeddedCover;

        // If user already started playing this track before batch finished, update deck art
        if (idx === currentTrackIndex) {
          updatePlatterVisuals(tracks[idx]);
        }
      }
      renderCrate();
    }
  }

  async function collectFilesFromDirectoryHandle(dirHandle) {
    const files = [];
    async function walk(handle) {
      for await (const entry of handle.values()) {
        if (entry.kind === 'file') {
          if (window.ID3Parser.isSupportedAudioFile(entry.name, '')) {
            files.push(await entry.getFile());
          }
        } else if (entry.kind === 'directory') {
          await walk(entry);
        }
      }
    }
    await walk(dirHandle);
    return files;
  }

  async function loadDesktopScannedFolder(scanned) {
    if (!scanned || !Array.isArray(scanned.files) || scanned.files.length === 0) {
      folderLabel.textContent = 'No supported audio files found';
      folderBadge.classList.remove('loaded');
      return;
    }

    const gen = ++folderLoadGeneration;
    clearTracks();

    folderBadge.classList.add('loaded');
    folderLabel.textContent = `${scanned.folderName} (${scanned.files.length} tracks)`;

    tracks = scanned.files.map((item, i) => {
      const meta = window.ID3Parser.parseFilenameMeta(item.name);
      return {
        id: i,
        file: null,
        diskPath: item.path,
        audioUrl: item.fileUrl,
        isObjectAudio: false,
        title: meta.title,
        artist: meta.artist,
        album: '',
        coverUrl: window.ID3Parser.createFallbackCoverDataUrl(meta.title, meta.artist),
        isObjectCover: false,
        duration: 0
      };
    });

    renderCrate();

    const BATCH = 6;
    for (let start = 0; start < scanned.files.length; start += BATCH) {
      if (gen !== folderLoadGeneration) return;
      const slice = scanned.files.slice(start, start + BATCH);
      const parsedBatch = await Promise.all(
        slice.map(async (item) => {
          const slices = await window.vinylDesktop.readMp3TagSlices(item.path);
          return window.ID3Parser.parseSlices(
            slices.headerBytes,
            slices.tailBytes,
            item.name
          );
        })
      );
      if (gen !== folderLoadGeneration) return;

      for (let j = 0; j < parsedBatch.length; j++) {
        const idx = start + j;
        const p = parsedBatch[j];
        tracks[idx].title = p.title;
        tracks[idx].artist = p.artist;
        tracks[idx].album = p.album;
        tracks[idx].coverUrl = p.coverUrl;
        tracks[idx].isObjectCover = p.hasEmbeddedCover;

        if (idx === currentTrackIndex) {
          updatePlatterVisuals(tracks[idx]);
        }
      }
      renderCrate();
    }
  }

  async function handleOpenFolderClick() {
    if (window.vinylDesktop) {
      folderLabel.textContent = 'Opening folder...';
      const result = await window.vinylDesktop.pickMusicFolder();
      if (!result || result.canceled) {
        if (tracks.length === 0) folderLabel.textContent = 'No folder loaded';
        return;
      }
      await loadDesktopScannedFolder(result);
      return;
    }

    if (typeof window.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        folderLabel.textContent = 'Scanning folder...';
        const files = await collectFilesFromDirectoryHandle(dirHandle);
        await loadMp3Files(files, dirHandle.name || 'Selected Folder');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    folderInput.value = '';
    folderInput.click();
  }

  openFolderBtn.addEventListener('click', handleOpenFolderClick);
  emptyOpenBtn.addEventListener('click', handleOpenFolderClick);

  folderInput.addEventListener('change', async () => {
    if (!folderInput.files || folderInput.files.length === 0) return;
    const first = folderInput.files[0];
    const rel = first.webkitRelativePath || '';
    const folderName = rel.includes('/') ? rel.split('/')[0] : 'Music Folder';
    await loadMp3Files(folderInput.files, folderName);
  });

  // External Window Drag & Drop (Folders or MP3 files from Explorer)
  let dragEnterDepth = 0;

  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
      dragEnterDepth++;
      windowDropOverlay.hidden = false;
    }
  });

  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
      e.preventDefault();
    }
  });

  window.addEventListener('dragleave', () => {
    if (dragEnterDepth > 0) dragEnterDepth--;
    if (dragEnterDepth === 0) {
      windowDropOverlay.hidden = true;
    }
  });

  async function readEntryRecursively(entry, outFiles) {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      if (window.ID3Parser.isSupportedAudioFile(file.name, file.type)) {
        outFiles.push(file);
      }
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let entries = [];
      while (true) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        entries = entries.concat(batch);
      }
      for (const child of entries) {
        await readEntryRecursively(child, outFiles);
      }
    }
  }

  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragEnterDepth = 0;
    windowDropOverlay.hidden = true;

    if (window.vinylDesktop && e.dataTransfer && e.dataTransfer.files.length > 0) {
      const paths = window.vinylDesktop.getDroppedFilePaths(e.dataTransfer.files);
      if (paths.length > 0) {
        const scanned = await window.vinylDesktop.scanPaths(paths);
        await loadDesktopScannedFolder(scanned);
        return;
      }
    }

    const items = e.dataTransfer ? Array.from(e.dataTransfer.items || []) : [];
    const collected = [];
    let folderName = 'Dropped Music';

    const entries = items
      .map((item) => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null))
      .filter(Boolean);

    if (entries.length > 0) {
      if (entries[0].isDirectory) folderName = entries[0].name;
      for (const entry of entries) {
        await readEntryRecursively(entry, collected);
      }
      await loadMp3Files(collected, folderName);
    } else if (e.dataTransfer && e.dataTransfer.files.length > 0) {
      await loadMp3Files(e.dataTransfer.files, folderName);
    }
  });

  // --- Built-in Musical Demo Vinyls (in-memory WAV synthesis) ---
  function createDemoCoverSvg(title, artist, c1, c2, accent) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${c1}"/>
          <stop offset="100%" stop-color="${c2}"/>
        </linearGradient>
      </defs>
      <rect width="240" height="240" fill="url(#bg)"/>
      <circle cx="120" cy="120" r="95" fill="none" stroke="${accent}" stroke-width="3" opacity="0.65"/>
      <polygon points="120,42 152,96 88,96" fill="${accent}" opacity="0.8"/>
      <text x="120" y="156" text-anchor="middle" fill="#fff" font-family="system-ui, sans-serif" font-size="16" font-weight="800">${title}</text>
      <text x="120" y="178" text-anchor="middle" fill="rgba(255,255,255,0.82)" font-family="system-ui, sans-serif" font-size="12">${artist}</text>
    </svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function synthesizeWavBlobUrl(chordsHz, bpm, durationSec) {
    const sampleRate = 22050;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + totalSamples * 2);
    const view = new DataView(buffer);

    const writeStr = (off, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + totalSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, totalSamples * 2, true);

    const beatSec = 60 / bpm;
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const beatIdx = Math.floor(t / beatSec);
      const chord = chordsHz[Math.floor(beatIdx / 2) % chordsHz.length];
      const beatFrac = (t % beatSec) / beatSec;
      const env = Math.exp(-beatFrac * 3.2);

      let sig = 0;
      for (let n = 0; n < chord.length; n++) {
        sig += Math.sin(2 * Math.PI * chord[n] * t) * (0.28 / chord.length);
      }
      // Gentle bass pulse + subtle analog warmth
      sig += Math.sin(2 * Math.PI * (chord[0] * 0.5) * t) * 0.22 * env;
      const sample = clamp(sig * (0.55 + 0.45 * env), -0.95, 0.95);
      view.setInt16(44 + i * 2, sample * 32767, true);
    }

    return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  }

  function loadDemoVinyls() {
    folderLoadGeneration++;
    clearTracks();

    const demos = [
      {
        title: 'Midnight Rhodes',
        artist: 'Vinyl Demo I',
        album: 'Studio Sessions',
        chords: [
          [261.63, 329.63, 392.0, 493.88],
          [220.0, 261.63, 329.63, 392.0],
          [174.61, 220.0, 261.63, 349.23],
          [196.0, 246.94, 293.66, 392.0]
        ],
        bpm: 92,
        c1: '#1e3a8a',
        c2: '#0f172a',
        accent: '#60a5fa'
      },
      {
        title: 'Sunset Groove',
        artist: 'Vinyl Demo II',
        album: 'Analog Tape',
        chords: [
          [293.66, 349.23, 440.0, 523.25],
          [196.0, 246.94, 293.66, 349.23],
          [261.63, 329.63, 392.0, 493.88],
          [220.0, 261.63, 329.63, 440.0]
        ],
        bpm: 108,
        c1: '#991b1b',
        c2: '#450a0a',
        accent: '#fbbf24'
      },
      {
        title: 'Velvet Echoes',
        artist: 'Vinyl Demo III',
        album: 'Late Night LP',
        chords: [
          [246.94, 293.66, 369.99, 440.0],
          [196.0, 246.94, 293.66, 369.99],
          [220.0, 277.18, 329.63, 440.0],
          [185.0, 220.0, 277.18, 369.99]
        ],
        bpm: 84,
        c1: '#065f46',
        c2: '#022c22',
        accent: '#34d399'
      }
    ];

    tracks = demos.map((d, i) => ({
      id: i,
      file: null,
      audioUrl: synthesizeWavBlobUrl(d.chords, d.bpm, 24),
      isObjectAudio: true,
      title: d.title,
      artist: d.artist,
      album: d.album,
      coverUrl: createDemoCoverSvg(d.title, d.artist, d.c1, d.c2, d.accent),
      isObjectCover: false,
      duration: 24
    }));

    folderBadge.classList.add('loaded');
    folderLabel.textContent = 'Demo Crate (3 vinyls)';
    renderCrate();
    loadTrack(0, false);
  }

  demoBtn.addEventListener('click', loadDemoVinyls);
  emptyDemoBtn.addEventListener('click', loadDemoVinyls);

  // --- Main 60/120fps Physics & Render Loop ---
  let lastFrameMs = performance.now();

  function tick(nowMs) {
    const dtSec = (nowMs - lastFrameMs) / 1000;
    lastFrameMs = nowMs;

    // Auto-scroll page up/down when dragging a vinyl disc near viewport edges
    if (shelfDrag && shelfDrag.isDragging) {
      const topZone = Math.min(130, window.innerHeight * 0.22);
      const bottomZone = window.innerHeight - 90;
      if (lastDragClientY < topZone && window.scrollY > 0) {
        const speed = Math.round(((topZone - lastDragClientY) / topZone) * 20 + 6);
        window.scrollBy(0, -speed);
      } else if (lastDragClientY > bottomZone) {
        const speed = Math.round(((lastDragClientY - bottomZone) / 90) * 18 + 4);
        window.scrollBy(0, speed);
      }
      platterDropZone.classList.toggle(
        'drop-active',
        isPointOverTurntable(lastDragClientX, lastDragClientY)
      );
    }

    const shouldSpin = isPlaying && !isTimelineDragging;
    const stepResult = physics.step(dtSec, shouldSpin, nowMs, playbackSpeed);

    const dur = trackDuration > 0 ? trackDuration : audio.duration || 0;

    if (!physics.isGrabbing && !physics.isDraggingArm && !isTimelineDragging && currentTrackIndex !== -1) {
      if (stepResult.isCoasting) {
        const coastRate = stepResult.coastVelocityDegPerSec / CONSTANTS.BASE_DEG_PER_SEC;
        if (scratchAudio.isReady()) {
          // Real forward & reverse audio playback at exact coasting momentum speed
          if (!audio.paused) {
            audio.pause();
            audioTemporarilyPausedForScrub = true;
          }
          if (!scratchAudio.active) {
            scratchAudio.start(virtualTime, 'coast');
          }
          if (dur > 0) {
            const deltaTime = coastRate * Math.min(0.05, Math.max(0, dtSec));
            virtualTime = wrapOrClampTime(virtualTime + deltaTime, dur);
            scratchAudio.update(virtualTime, coastRate, 'coast');
          }
        } else if (stepResult.playbackRate > 0 && isPlaying) {
          // Fallback while buffer decodes: moderate forward pitch-bend
          const rate = clamp(stepResult.playbackRate, 0.35, 3.0);
          if (Math.abs(audio.playbackRate - rate) > 0.02) {
            audio.playbackRate = rate;
          }
          let justSeeked = false;
          if (audio.paused) {
            if (dur > 0 && Number.isFinite(audio.duration)) {
              audio.currentTime = clamp(virtualTime, 0, dur);
              justSeeked = true;
            }
            audio.play().catch(() => {});
            audioTemporarilyPausedForScrub = false;
          }
          if (!justSeeked && !audio.seeking) {
            virtualTime = audio.currentTime;
          }
        } else {
          // Fallback extreme forward/reverse scrub while decoding
          if (!audio.paused) {
            audio.pause();
            audioTemporarilyPausedForScrub = true;
          }
          if (dur > 0) {
            virtualTime = wrapOrClampTime(virtualTime + stepResult.scrubDeltaSec, dur);
            if (nowMs - lastAudioSyncMs > 70 && Number.isFinite(audio.duration)) {
              audio.currentTime = virtualTime;
              lastAudioSyncMs = nowMs;
            }
          }
        }
      } else {
        if (scratchAudio.active) {
          virtualTime = scratchAudio.stop();
          audioTemporarilyPausedForScrub = true;
        }
        if (isPlaying) {
          // Normal settled playback at 20 RPM * playbackSpeed
          if (Math.abs(audio.playbackRate - playbackSpeed) > 0.01) {
            audio.playbackRate = playbackSpeed;
          }
          let justSeeked = false;
          if (audioTemporarilyPausedForScrub) {
            audioTemporarilyPausedForScrub = false;
            if (dur > 0 && Number.isFinite(audio.duration)) {
              audio.currentTime = clamp(virtualTime, 0, dur);
              justSeeked = true;
            }
            audio.play().catch(() => {});
          }
          if (!justSeeked && !audio.seeking) {
            virtualTime = audio.currentTime;
          }
        }
      }

      if (dur > 0) {
        updateTimelineUI(virtualTime, dur);
        if (isPlaying) {
          physics.targetArmAngle = progressToArmAngle(virtualTime / dur);
        }
      }
    }

    // Apply GPU-accelerated transforms
    turntableDisc.style.transform = `rotate(${physics.discAngle.toFixed(2)}deg)`;
    tonearmGroup.setAttribute(
      'transform',
      `translate(${CONSTANTS.ARM_PIVOT_X}, ${CONSTANTS.ARM_PIVOT_Y}) rotate(${physics.armAngle.toFixed(2)})`
    );

    // Update live RPM & status readout
    const rpm = (physics.angularVelocity / 360) * 60;
    rpmReadout.textContent = `${rpm.toFixed(1)} RPM`;

    statusPill.classList.remove('playing', 'coasting');
    if (physics.isGrabbing) {
      statusPill.textContent = 'SCRATCHING';
      statusPill.classList.add('coasting');
    } else if (stepResult.isCoasting) {
      statusPill.textContent = 'COASTING';
      statusPill.classList.add('coasting');
    } else if (isPlaying) {
      statusPill.textContent = 'PLAYING';
      statusPill.classList.add('playing');
    } else {
      statusPill.textContent = 'PAUSED';
    }

    requestAnimationFrame(tick);
  }

  // --- 10-Band Audio Equaliser UI & Persistence ---
  const EQ_STORAGE_KEY = 'vinylDeck.eqState.v1';
  const eqBandElements = [];

  function saveEqState() {
    try {
      localStorage.setItem(
        EQ_STORAGE_KEY,
        JSON.stringify({
          enabled: equalizer.enabled,
          preset: equalizer.activePreset,
          gains: equalizer.gains
        })
      );
    } catch (_) {}
  }

  function loadEqState() {
    try {
      const raw = localStorage.getItem(EQ_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed.enabled === 'boolean') {
        equalizer.setEnabled(parsed.enabled);
      }
      if (Array.isArray(parsed.gains) && parsed.gains.length === EQ_BANDS.length) {
        equalizer.setAllGains(parsed.gains, parsed.preset || 'custom');
      }
    } catch (_) {}
  }

  function formatDb(val) {
    const rounded = Math.round(val * 10) / 10;
    const str = Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
    return `${rounded > 0 ? '+' : ''}${str} dB`;
  }

  function renderEqCurve() {
    const w = 600;
    const h = 64;
    const padX = 24;
    const padY = 8;
    const usableW = w - padX * 2;
    const midY = h / 2;
    const maxOffset = h / 2 - padY;

    const pts = equalizer.gains.map((g, i) => {
      const x = padX + (i / (EQ_BANDS.length - 1)) * usableW;
      const norm = equalizer.enabled ? g / EQ_MAX_DB : 0;
      const y = midY - norm * maxOffset;
      return { x, y };
    });

    if (pts.length === 0) return;

    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = ((p0.x + p1.x) / 2).toFixed(1);
      d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    eqCurvePath.setAttribute('d', d);

    const areaD = `${d} L ${pts[pts.length - 1].x.toFixed(1)} ${midY} L ${pts[0].x.toFixed(1)} ${midY} Z`;
    eqCurveArea.setAttribute('d', areaD);
  }

  function syncEqUI() {
    eqPowerBtn.classList.toggle('active', equalizer.enabled);
    eqPowerBtn.setAttribute('aria-pressed', String(equalizer.enabled));
    eqPowerLabel.textContent = equalizer.enabled ? 'EQ ON' : 'BYPASS';
    eqPanel.classList.toggle('bypassed', !equalizer.enabled);
    eqToggleBtn.classList.toggle('eq-active', equalizer.hasNonFlatGain() || equalizer.enabled);

    if (eqPresetSelect.querySelector(`option[value="${equalizer.activePreset}"]`)) {
      eqPresetSelect.value = equalizer.activePreset;
    } else {
      eqPresetSelect.value = 'custom';
    }

    for (let i = 0; i < EQ_BANDS.length; i++) {
      const gain = equalizer.gains[i];
      const item = eqBandElements[i];
      if (!item) continue;
      item.slider.value = String(gain);
      item.readout.textContent = formatDb(gain);
      item.readout.classList.toggle('boost', gain > 0.05);
      item.readout.classList.toggle('cut', gain < -0.05);
    }

    renderEqCurve();
  }

  function buildEqBands() {
    eqBandsGrid.innerHTML = '';
    EQ_BANDS.forEach((band, idx) => {
      const col = document.createElement('div');
      col.className = 'eq-band-col';

      const readout = document.createElement('span');
      readout.className = 'eq-band-db';
      readout.textContent = '0 dB';

      const slot = document.createElement('div');
      slot.className = 'eq-slider-slot';

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'eq-band-slider';
      slider.min = String(EQ_MIN_DB);
      slider.max = String(EQ_MAX_DB);
      slider.step = '0.5';
      slider.value = '0';
      slider.setAttribute('aria-label', `${band.label} Hz gain`);

      slider.addEventListener('input', () => {
        equalizer.resume();
        equalizer.setBandGain(idx, parseFloat(slider.value));
        syncEqUI();
        saveEqState();
      });

      slider.addEventListener('dblclick', () => {
        equalizer.resume();
        equalizer.setBandGain(idx, 0);
        syncEqUI();
        saveEqState();
      });

      const freqLabel = document.createElement('span');
      freqLabel.className = 'eq-band-freq';
      freqLabel.textContent = band.label;

      slot.appendChild(slider);
      col.appendChild(readout);
      col.appendChild(slot);
      col.appendChild(freqLabel);
      eqBandsGrid.appendChild(col);

      eqBandElements.push({ slider, readout });
    });
  }

  eqToggleBtn.addEventListener('click', () => {
    const isHidden = eqPanel.hidden;
    eqPanel.hidden = !isHidden;
    eqToggleBtn.setAttribute('aria-expanded', String(isHidden));
  });

  eqPowerBtn.addEventListener('click', () => {
    equalizer.resume();
    equalizer.setEnabled(!equalizer.enabled);
    syncEqUI();
    saveEqState();
  });

  eqPresetSelect.addEventListener('change', () => {
    equalizer.resume();
    equalizer.applyPreset(eqPresetSelect.value);
    syncEqUI();
    saveEqState();
  });

  eqResetBtn.addEventListener('click', () => {
    equalizer.resume();
    equalizer.reset();
    syncEqUI();
    saveEqState();
  });

  buildEqBands();
  loadEqState();
  syncEqUI();

  try {
    setLooping(localStorage.getItem(LOOP_STORAGE_KEY) === 'true');
    setDeckLayout(localStorage.getItem(LAYOUT_STORAGE_KEY) || 'top');
    setVinylPitch(localStorage.getItem(VINYL_PITCH_STORAGE_KEY) === 'true');
    const savedSpeed = parseFloat(localStorage.getItem(SPEED_STORAGE_KEY));
    if (Number.isFinite(savedSpeed)) setPlaybackSpeed(savedSpeed);
  } catch (_) {}

  if (window.vinylDesktop) {
    window.vinylDesktop
      .loadSavedFolder()
      .then((saved) => {
        if (saved && Array.isArray(saved.files) && saved.files.length > 0) {
          loadDesktopScannedFolder(saved);
        }
      })
      .catch(() => {});
  }

  requestAnimationFrame(tick);
})();
