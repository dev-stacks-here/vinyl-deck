const assert = require('assert');
const http = require('http');
const path = require('path');
const fs = require('fs');

const ID3Parser = require('../js/id3Parser.js');
const TurntablePhysics = require('../js/turntablePhysics.js');
const EqualizerModule = require('../js/equalizer.js');

function encodeSynchsafe(n) {
  return [
    (n >> 21) & 0x7f,
    (n >> 14) & 0x7f,
    (n >> 7) & 0x7f,
    n & 0x7f
  ];
}

function encodeUint32BE(n) {
  return [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function buildTextFrame(id, text, isV24) {
  const payload = Buffer.concat([Buffer.from([0x03]), Buffer.from(text, 'utf8')]);
  const sizeBytes = isV24
    ? encodeSynchsafe(payload.length)
    : encodeUint32BE(payload.length);
  return Buffer.concat([
    Buffer.from(id, 'ascii'),
    Buffer.from(sizeBytes),
    Buffer.from([0, 0]),
    payload
  ]);
}

function buildApicFrame(mime, imgBytes, isV24) {
  const payload = Buffer.concat([
    Buffer.from([0x00]), // ISO-8859-1
    Buffer.from(mime + '\0', 'ascii'),
    Buffer.from([0x03]), // Front Cover
    Buffer.from('cover\0', 'ascii'),
    imgBytes
  ]);
  const sizeBytes = isV24
    ? encodeSynchsafe(payload.length)
    : encodeUint32BE(payload.length);
  return Buffer.concat([
    Buffer.from('APIC', 'ascii'),
    Buffer.from(sizeBytes),
    Buffer.from([0, 0]),
    payload
  ]);
}

// 1. Test ID3v2.3 & ID3v2.4 cover art and text extraction
for (const version of [3, 4]) {
  const isV24 = version === 4;
  const fakeJpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0xff, 0xd9
  ]);
  const frames = Buffer.concat([
    buildTextFrame('TIT2', 'Turntable Blues', isV24),
    buildTextFrame('TPE1', 'Analog Quartet', isV24),
    buildTextFrame('TALB', 'Wax Sessions', isV24),
    buildApicFrame('image/jpeg', fakeJpeg, isV24)
  ]);
  const header = Buffer.from([
    0x49, 0x44, 0x33, version, 0x00, 0x00,
    ...encodeSynchsafe(frames.length)
  ]);
  const tagBuf = new Uint8Array(Buffer.concat([header, frames]));
  const parsed = ID3Parser.parseID3v2Buffer(tagBuf);

  assert.strictEqual(parsed.title, 'Turntable Blues');
  assert.strictEqual(parsed.artist, 'Analog Quartet');
  assert.strictEqual(parsed.album, 'Wax Sessions');
  assert.ok(parsed.cover, `Expected cover art for ID3v2.${version}`);
  assert.strictEqual(parsed.cover.mime, 'image/jpeg');
  assert.strictEqual(parsed.cover.data.length, fakeJpeg.length);
}

// 2. Test ID3v1 fallback
const v1 = Buffer.alloc(128, 0);
v1.write('TAG', 0, 'ascii');
v1.write('Old Track', 3, 'ascii');
v1.write('Classic Band', 33, 'ascii');
const v1Parsed = ID3Parser.parseID3v1Buffer(new Uint8Array(v1));
assert.strictEqual(v1Parsed.title, 'Old Track');
assert.strictEqual(v1Parsed.artist, 'Classic Band');

// 3. Test Turntable Physics: tonearm & disc scrub speed + swift jerk momentum
const {
  CONSTANTS,
  PlatterPhysics,
  progressToArmAngle,
  armAngleToProgress,
  isArmOnRecord
} = TurntablePhysics;

assert.strictEqual(CONSTANTS.BASE_RPM, 20, 'Default rotating speed must be 20 RPM');
assert.strictEqual(CONSTANTS.BASE_DEG_PER_SEC, 120, '20 RPM equals 120 deg/sec');
assert.strictEqual(CONSTANTS.SCRUB_SEC_PER_REV, 3.0, '1 rev at 20 RPM equals 3.0s');

for (const ext of ['.mp3', '.flac', '.m4a', '.wav', '.ogg', '.opus', '.aac', '.webm']) {
  assert.strictEqual(
    ID3Parser.isSupportedAudioFile(`song${ext}`, ''),
    true,
    `Should support ${ext}`
  );
}

assert.strictEqual(isArmOnRecord(CONSTANTS.ARM_REST_ANGLE), false);
assert.strictEqual(isArmOnRecord(CONSTANTS.ARM_OUTER_ANGLE), true);
assert.ok(Math.abs(armAngleToProgress(progressToArmAngle(0.5)) - 0.5) < 1e-6);

// Verify disc scrub per degree is much finer/slower than tonearm sweep per degree
const songDuration = 180; // 3-minute song
const armSecPerDeg = songDuration / (CONSTANTS.ARM_INNER_ANGLE - CONSTANTS.ARM_OUTER_ANGLE);
const discSecPerDeg = CONSTANTS.SCRUB_SEC_PER_REV / 360;
assert.ok(
  discSecPerDeg < armSecPerDeg * 0.05,
  'Disc scrubbing should be much finer/slower than tonearm sideways sweep'
);

// Verify swift jerk momentum while playing
const physics = new PlatterPhysics();
physics.angularVelocity = CONSTANTS.BASE_DEG_PER_SEC;
physics.startGrab(350, 220, 1000);
const scrub1 = physics.moveGrab(340, 260, 1016);
const scrub2 = physics.moveGrab(310, 300, 1032);
assert.ok(scrub1 + scrub2 > 0, 'Clockwise spin should advance song time');
physics.endGrab(1032);

const initialReleaseVel = physics.angularVelocity;
assert.ok(
  initialReleaseVel > CONSTANTS.BASE_DEG_PER_SEC * 2,
  `Expected swift jerk velocity > 400 deg/s, got ${initialReleaseVel}`
);

// Step 0.5s: should still be coasting above normal 200 deg/s
let coastingDetected = false;
for (let i = 0; i < 30; i++) {
  const res = physics.step(1 / 60, true);
  if (res.isCoasting) coastingDetected = true;
}
assert.ok(coastingDetected, 'Platter should coast with momentum after swift jerk');
assert.ok(
  physics.angularVelocity > CONSTANTS.BASE_DEG_PER_SEC &&
    physics.angularVelocity < initialReleaseVel,
  'Velocity should decay smoothly toward 33.3 RPM'
);

// Step another 3.0s: should regain normal 120 deg/s (20 RPM) speed
for (let i = 0; i < 180; i++) {
  physics.step(1 / 60, true);
}
assert.strictEqual(
  physics.angularVelocity,
  CONSTANTS.BASE_DEG_PER_SEC,
  'Platter should regain previous 20 RPM speed after coasting'
);

// Verify reverse spin (rewinding) produces negative delta and negative coast velocity
physics.startGrab(350, 220, 2000);
const revDelta = physics.moveGrab(340, 180, 2016);
assert.ok(revDelta < 0, 'Counter-clockwise spin should rewind song time');
physics.endGrab(2016);
assert.ok(physics.angularVelocity < 0, 'Reverse jerk should coast with negative velocity');

// Verify playback speed multiplier scales turntable RPM cleanly
for (let i = 0; i < 240; i++) {
  physics.step(1 / 60, true, 3000 + i * 16, 1.5);
}
assert.strictEqual(
  physics.angularVelocity,
  CONSTANTS.BASE_DEG_PER_SEC * 1.5,
  '1.5x speed should spin platter at 30 RPM (180 deg/s)'
);
for (let i = 0; i < 240; i++) {
  physics.step(1 / 60, true, 7000 + i * 16, 0.5);
}
assert.strictEqual(
  physics.angularVelocity,
  CONSTANTS.BASE_DEG_PER_SEC * 0.5,
  '0.5x speed should spin platter at 10 RPM (60 deg/s)'
);

// 4. Test 10-Band Audio Equalizer
assert.strictEqual(EqualizerModule.BANDS.length, 10, 'Equalizer must have 10 bands');
const eq = new EqualizerModule.AudioEqualizer(null);
assert.strictEqual(eq.gains.length, 10);
assert.strictEqual(eq.applyPreset('bass'), true);
assert.strictEqual(eq.activePreset, 'bass');
assert.ok(eq.gains[0] > 0, 'Bass Boost preset should boost 31Hz band');
eq.setBandGain(0, 99);
assert.strictEqual(eq.gains[0], EqualizerModule.MAX_DB, 'Band gain should clamp to +12dB');
eq.setBandGain(5, -99);
assert.strictEqual(eq.gains[5], EqualizerModule.MIN_DB, 'Band gain should clamp to -12dB');
eq.setEnabled(false);
assert.strictEqual(eq.hasNonFlatGain(), false, 'Bypassed EQ should report inactive');
eq.setEnabled(true);
eq.reset();
assert.ok(eq.gains.every((g) => g === 0), 'Reset should zero all 10 bands');

// 5. Verify all JS syntax compiles cleanly
const jsFiles = [
  '../js/id3Parser.js',
  '../js/turntablePhysics.js',
  '../js/equalizer.js',
  '../js/scratchAudio.js',
  '../js/app.js',
  '../server.js'
];
for (const rel of jsFiles) {
  const code = fs.readFileSync(path.join(__dirname, rel), 'utf8');
  new Function(code); // throws SyntaxError if invalid
}

console.log('ALL TESTS PASSED: ID3 parser, turntable physics, 10-band EQ, and JS syntax.');
