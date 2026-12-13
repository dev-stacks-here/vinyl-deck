/**
 * Turntable kinematics & momentum physics engine.
 * Works in browser and Node.js for deterministic verification.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TurntablePhysics = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CONSTANTS = {
    STAGE_WIDTH: 640,
    STAGE_HEIGHT: 440,
    PLATTER_CX: 235,
    PLATTER_CY: 220,
    ARM_PIVOT_X: 516,
    ARM_PIVOT_Y: 82,
    ARM_LENGTH: 270,

    // Tonearm angles (degrees clockwise from +X around pivot)
    ARM_MIN_ANGLE: 90,
    ARM_REST_ANGLE: 94,
    ARM_DROP_THRESHOLD: 119.5,
    ARM_OUTER_ANGLE: 122, // 0% song progress (outer groove)
    ARM_INNER_ANGLE: 143, // 100% song progress (inner groove)
    ARM_MAX_ANGLE: 146,

    // Platter speed & momentum (default 20 RPM)
    BASE_RPM: 20,
    BASE_DEG_PER_SEC: 120, // 20 RPM * 360 / 60 = 120 deg/s
    SCRUB_SEC_PER_REV: 3.0, // 1 rev = 3.0s at 20 RPM (much finer than sweeping tonearm sideways)
    MOMENTUM_FRICTION: 2.05, // Heavy platter inertia decay rate (1/s)
    MAX_SPIN_VELOCITY: 2600,
    VELOCITY_SETTLE_EPSILON: 8
  };

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function normalizeAngleDeltaDeg(deltaDeg) {
    let d = ((deltaDeg + 180) % 360 + 360) % 360 - 180;
    return d;
  }

  function progressToArmAngle(progress) {
    const p = clamp(progress || 0, 0, 1);
    return (
      CONSTANTS.ARM_OUTER_ANGLE +
      p * (CONSTANTS.ARM_INNER_ANGLE - CONSTANTS.ARM_OUTER_ANGLE)
    );
  }

  function armAngleToProgress(angleDeg) {
    const span = CONSTANTS.ARM_INNER_ANGLE - CONSTANTS.ARM_OUTER_ANGLE;
    return clamp((angleDeg - CONSTANTS.ARM_OUTER_ANGLE) / span, 0, 1);
  }

  function isArmOnRecord(angleDeg) {
    return angleDeg >= CONSTANTS.ARM_DROP_THRESHOLD;
  }

  function pointerToArmAngle(stageX, stageY) {
    const dx = stageX - CONSTANTS.ARM_PIVOT_X;
    const dy = stageY - CONSTANTS.ARM_PIVOT_Y;
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    return clamp(deg, CONSTANTS.ARM_MIN_ANGLE, CONSTANTS.ARM_MAX_ANGLE);
  }

  function pointerToDiscAngle(stageX, stageY) {
    const dx = stageX - CONSTANTS.PLATTER_CX;
    const dy = stageY - CONSTANTS.PLATTER_CY;
    return (Math.atan2(dy, dx) * 180) / Math.PI;
  }

  class PlatterPhysics {
    constructor() {
      this.discAngle = 0;
      this.angularVelocity = 0;
      this.isGrabbing = false;
      this.hasUserMomentum = false;
      this.lastPointerAngle = 0;
      this.lastMoveTime = 0;
      this.grabVelocity = 0;
      this.armAngle = CONSTANTS.ARM_REST_ANGLE;
      this.targetArmAngle = CONSTANTS.ARM_REST_ANGLE;
      this.isDraggingArm = false;
    }

    startGrab(stageX, stageY, nowMs) {
      this.isGrabbing = true;
      this.hasUserMomentum = false;
      this.lastPointerAngle = pointerToDiscAngle(stageX, stageY);
      this.lastMoveTime = nowMs;
      this.grabVelocity = 0;
    }

    /**
     * Moves grabbed disc and returns scrubTimeDelta (seconds).
     */
    moveGrab(stageX, stageY, nowMs) {
      if (!this.isGrabbing) return 0;
      const angle = pointerToDiscAngle(stageX, stageY);
      const dAngle = normalizeAngleDeltaDeg(angle - this.lastPointerAngle);
      const dtSec = Math.max(0.004, (nowMs - this.lastMoveTime) / 1000);

      this.discAngle = (this.discAngle + dAngle + 360) % 360;
      const instantVel = clamp(
        dAngle / dtSec,
        -CONSTANTS.MAX_SPIN_VELOCITY,
        CONSTANTS.MAX_SPIN_VELOCITY
      );
      // Exponential moving average captures swift jerks right before release
      this.grabVelocity = this.grabVelocity * 0.45 + instantVel * 0.55;
      this.angularVelocity = this.grabVelocity;

      this.lastPointerAngle = angle;
      this.lastMoveTime = nowMs;

      return (dAngle / 360) * CONSTANTS.SCRUB_SEC_PER_REV;
    }

    endGrab(nowMs) {
      if (!this.isGrabbing) return;
      this.isGrabbing = false;
      // If user held still for >90ms before releasing, zero out residual velocity
      const idleMs = nowMs - this.lastMoveTime;
      const releaseVel = idleMs > 90 ? 0 : this.grabVelocity;
      this.angularVelocity = clamp(
        releaseVel,
        -CONSTANTS.MAX_SPIN_VELOCITY,
        CONSTANTS.MAX_SPIN_VELOCITY
      );
      this.hasUserMomentum = Math.abs(this.angularVelocity) > CONSTANTS.VELOCITY_SETTLE_EPSILON;
      this.grabVelocity = 0;
    }

    /**
     * Advances platter rotation and tonearm smoothing by dtSec.
     * Returns { isCoasting, scrubDeltaSec, playbackRate, coastVelocityDegPerSec }
     */
    step(dtSec, isPlaying, nowMs, speedMultiplier = 1.0) {
      const dt = Math.min(0.05, Math.max(0, dtSec));
      const speed = clamp(Number(speedMultiplier) || 1.0, 0.25, 3.0);
      const targetVel = isPlaying ? CONSTANTS.BASE_DEG_PER_SEC * speed : 0;

      let isCoasting = false;
      let scrubDeltaSec = 0;
      let playbackRate = speed;
      let coastVelocityDegPerSec = this.angularVelocity;

      if (this.isGrabbing) {
        if (nowMs && nowMs - this.lastMoveTime > 45) {
          this.grabVelocity *= Math.exp(-22 * dt);
          if (Math.abs(this.grabVelocity) < 4) this.grabVelocity = 0;
          this.angularVelocity = this.grabVelocity;
        }
        coastVelocityDegPerSec = this.angularVelocity;
      } else {
        const prevVel = this.angularVelocity;
        // Faster spin-up from motor when starting normally; heavy inertia when coasting from jerk
        const friction = this.hasUserMomentum
          ? CONSTANTS.MOMENTUM_FRICTION
          : isPlaying
          ? 6.0
          : 3.4;
        const decay = 1 - Math.exp(-friction * dt);
        this.angularVelocity += (targetVel - this.angularVelocity) * decay;

        if (
          Math.abs(this.angularVelocity - targetVel) <
          CONSTANTS.VELOCITY_SETTLE_EPSILON
        ) {
          this.angularVelocity = targetVel;
          this.hasUserMomentum = false;
        } else if (this.hasUserMomentum) {
          isCoasting = true;
        }

        const avgVel = 0.5 * (prevVel + this.angularVelocity);
        coastVelocityDegPerSec = avgVel;
        this.discAngle = ((this.discAngle + avgVel * dt) % 360 + 360) % 360;

        if (isCoasting) {
          const ratio = avgVel / CONSTANTS.BASE_DEG_PER_SEC;
          if (isPlaying && ratio >= 0.35 && ratio <= 3.0) {
            playbackRate = ratio;
          } else {
            // Extreme forward jerk or backward spin scrubs timeline directly
            scrubDeltaSec =
              ((avgVel * dt) / 360) * CONSTANTS.SCRUB_SEC_PER_REV;
            playbackRate = 0;
          }
        }
      }

      // Smooth tonearm glide when not manually dragging it
      if (!this.isDraggingArm) {
        const armDecay = 1 - Math.exp(-14 * dt);
        this.armAngle += (this.targetArmAngle - this.armAngle) * armDecay;
      }

      return {
        isCoasting,
        scrubDeltaSec,
        playbackRate,
        coastVelocityDegPerSec
      };
    }
  }

  return {
    CONSTANTS,
    clamp,
    normalizeAngleDeltaDeg,
    progressToArmAngle,
    armAngleToProgress,
    isArmOnRecord,
    pointerToArmAngle,
    pointerToDiscAngle,
    PlatterPhysics
  };
}));
