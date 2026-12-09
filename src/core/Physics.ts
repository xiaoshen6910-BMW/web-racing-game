import * as THREE from 'three';
import type {
  CarConfig,
  DriveInput,
  EffectiveCarStats,
  PlayerUpgrades,
  ProTuningConfig,
} from '../types/game';
import { getDefaultUpgrades, resolveCarStats } from '../config/cars';
import type { TrackPath, TrackProjection } from './TrackBuilder';

const TMP_RIGHT = new THREE.Vector3();
const TMP_FORWARD = new THREE.Vector3();

/**
 * Lightweight arcade vehicle dynamics:
 *  - velocity is kept in world space so the car can slide sideways while drifting
 *  - the track spline projects the car and acts as a hard guard-rail constraint
 *  - drift charge feeds a nitro tank and rewards a mini-boost on release
 */
export class VehiclePhysics {
  readonly track: TrackPath;
  readonly config: CarConfig;
  readonly stats: EffectiveCarStats;

  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector2(); // world XZ velocity, m/s

  heading = 0;
  pitch = 0;
  speed = 0; // signed forward speed (m/s)
  lateralSpeed = 0;
  steer = 0; // smoothed visual steering, -1..1
  throttle = 0;

  nitro = 100; // 0..100
  isDrifting = false;
  isNitroActive = false;
  isBoosting = false;
  isSlipstreaming = false;
  driftCharge = 0; // 0..100
  boostTimer = 0;
  boostPower = 0;
  nitroTimer = 0;

  /** Double-circle capsule dimensions shared with RaceManager collisions. */
  readonly collisionHalfLength = 1.08;
  readonly collisionRadius = 1.02;

  splineProgress = 0;
  previousProgress = 0;
  trackLateral = 0;
  lap = 1;
  lapTimes: number[] = [];
  finished = false;
  finishTime = 0;

  onCollision?: (intensity: number) => void;
  onDriftEnd?: (charge: number) => void;
  onBoost?: (power: number) => void;

  private lastIndex = -1;
  private collisionCooldown = 0;
  private surfaceGrip = 1;

  constructor(
    track: TrackPath,
    config: CarConfig,
    upgrades: PlayerUpgrades = getDefaultUpgrades(),
    tuning: ProTuningConfig = { gripVsDrift: 0, accelVsTopSpeed: 0 },
  ) {
    this.track = track;
    this.config = config;
    this.stats = resolveCarStats(config, upgrades, tuning);
  }

  /** Weather grip multiplier: HEAVY_RAIN uses 0.86. */
  setSurfaceGrip(multiplier: number): void {
    // Off-road hardware keeps full mechanical grip even in the storm.
    this.surfaceGrip =
      this.config.group === 'OFFROAD'
        ? 1
        : THREE.MathUtils.clamp(multiplier, 0.55, 1.2);
  }

  get collisionMass(): number {
    return this.stats.collisionMass;
  }

  get gripMultiplier(): number {
    return this.surfaceGrip;
  }

  get speedKmh(): number {
    return Math.hypot(this.velocity.x, this.velocity.y) * 3.6;
  }

  /** Magnitude of the world-space velocity, including sideways slip. */
  get motionSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.y);
  }

  get maxSpeed(): number {
    let max = this.stats.maxSpeed;
    if (this.slipstreaming) max *= 1.12;
    if (this.isNitroActive) max *= 1.22 * this.stats.nitroBoostMultiplier;
    if (this.boostTimer > 0) max *= 1.12 + this.boostPower * 0.06;
    return max;
  }

  private slipstreaming = false;

  /** Called every physics tick by RaceManager after its slipstream scan. */
  setSlipstream(active: boolean): void {
    this.slipstreaming = active;
    this.isSlipstreaming = active;
  }

  reset(progress = 0.003, lateral = 0): void {
    const frame = this.track.frameAt(progress);
    this.position.copy(frame.position).addScaledVector(frame.right, lateral);
    this.position.y += lateral * Math.tan(frame.bank) + 0.02;
    this.heading = Math.atan2(frame.flatTangent.x, frame.flatTangent.z);
    this.velocity.set(0, 0);
    this.speed = 0;
    this.lateralSpeed = 0;
    this.steer = 0;
    this.throttle = 0;
    this.nitro = 100;
    this.isDrifting = false;
    this.isNitroActive = false;
    this.isBoosting = false;
    this.isSlipstreaming = false;
    this.slipstreaming = false;
    this.driftCharge = 0;
    this.boostTimer = 0;
    this.boostPower = 0;
    this.splineProgress = progress;
    this.previousProgress = progress;
    this.trackLateral = lateral;
    this.lastIndex = Math.floor(progress * this.track.count) % this.track.count;
    this.collisionCooldown = 0;
    this.finished = false;
    this.finishTime = 0;
    this.pitch = -Math.asin(THREE.MathUtils.clamp(frame.tangent.y, -0.6, 0.6));
  }

  /** Places the car at the nearest point on track (used by the R key). */
  respawn(): void {
    const projection = this.track.project(
      this.position.x,
      this.position.z,
      this.lastIndex,
      this.position.y,
    );
    const limit = this.track.halfWidth - 1.2;
    const lateral = THREE.MathUtils.clamp(projection.lateral, -limit, limit);
    const progress = projection.progress;
    const frame = this.track.frameAt(progress);
    this.position.copy(frame.position).addScaledVector(frame.right, lateral);
    this.position.y += lateral * Math.tan(frame.bank) + 0.02;
    this.heading = Math.atan2(frame.flatTangent.x, frame.flatTangent.z);
    this.velocity.set(0, 0);
    this.speed = 0;
    this.lateralSpeed = 0;
    this.steer = 0;
    this.throttle = 0;
    this.isDrifting = false;
    this.isSlipstreaming = false;
    this.slipstreaming = false;
    this.driftCharge = 0;
    this.boostTimer = 0;
    this.boostPower = 0;
    this.splineProgress = progress;
    this.previousProgress = progress;
    this.trackLateral = lateral;
    this.lastIndex = Math.floor(progress * this.track.count) % this.track.count;
    this.pitch = -Math.asin(THREE.MathUtils.clamp(frame.tangent.y, -0.6, 0.6));
  }

  applyBoost(duration = 0.9, power = 1): void {
    this.boostTimer = Math.max(this.boostTimer, duration);
    this.boostPower = Math.max(this.boostPower, power);
    this.onBoost?.(power);
  }

  addNitro(amount: number): void {
    this.nitro = THREE.MathUtils.clamp(this.nitro + amount, 0, 100);
  }

  /** Boost pad: immediate kick, a short overboost and a nitro top-up. */
  applyBoostPad(): void {
    this.applyBoost(1.05, 1);
    this.nitro = Math.min(100, this.nitro + 14);
    const forwardX = Math.sin(this.heading);
    const forwardZ = Math.cos(this.heading);
    this.velocity.x += forwardX * 4;
    this.velocity.y += forwardZ * 4;
  }

  /** World-space impulse used by car-to-car contact resolution. */
  applyImpulse(x: number, z: number): void {
    this.velocity.x += x;
    this.velocity.y += z;
  }

  /** Positional correction after a collision; keeps the car on its deck. */
  nudge(x: number, z: number): void {
    this.position.x += x;
    this.position.z += z;
  }

  /**
   * Police / pursuit height lock: snap the chassis onto the spline's current
   * deck. At a figure-8 overpass this uses splineProgress, so a pursuer can
   * never drop through the elevated deck or get stuck at ground height.
   */
  alignToSplineHeight(): void {
    const frame = this.track.frameAt(this.splineProgress);
    this.position.y =
      frame.position.y + this.trackLateral * Math.tan(frame.bank) + 0.02;
  }

  /** Recompute surface height/lateral after an external position change. */
  settleOnTrack(): void {
    const projection = this.track.project(
      this.position.x,
      this.position.z,
      this.lastIndex,
      this.position.y,
    );
    this.lastIndex = projection.index;
    this.trackLateral = projection.lateral;
    this.position.y =
      projection.height + projection.lateral * Math.tan(projection.bank) + 0.02;
  }

  update(dt: number, input: DriveInput): void {
    if (this.finished) {
      // Coast to a stop after crossing the finish line.
      this.velocity.multiplyScalar(Math.exp(-2.2 * dt));
      this.speed = this.velocity.dot(this.forward2D());
      this.integrate(dt);
      return;
    }

    const steerTarget = THREE.MathUtils.clamp(input.steer, -1, 1);
    const steerRate = this.isDrifting ? 7 : 5;
    this.steer += THREE.MathUtils.clamp(steerTarget - this.steer, -steerRate * dt, steerRate * dt);
    if (Math.abs(steerTarget) < 0.01 && Math.abs(this.steer) < 0.02) this.steer = 0;
    this.throttle = THREE.MathUtils.clamp(input.throttle, -1, 1);

    const forward = this.forward2D();
    const right = this.right2D();
    let vForward = this.velocity.dot(forward);
    let vLateral = this.velocity.dot(right);
    const motionSpeed = this.velocity.length();
    const absSpeed = motionSpeed;

    // ---- Drift state machine -------------------------------------
    // 40% of the car's top speed is enough to initiate a slide. The raw
    // steering input is used so the drift starts on the same frame the
    // player presses Space + a direction.
    const driftEntrySpeed = this.stats.maxSpeed * 0.4;
    const canDrift = motionSpeed >= driftEntrySpeed;
    const wantsDrift = input.drift && canDrift && Math.abs(steerTarget) > 0.08;
    if (wantsDrift) {
      if (!this.isDrifting) {
        this.isDrifting = true;
        this.driftCharge = 0;
      }
    } else if (this.isDrifting && (!input.drift || motionSpeed < driftEntrySpeed * 0.45)) {
      this.endDrift();
    }

    if (this.isDrifting) {
      // 0 -> 100% in roughly 1.5 seconds at full steering lock.
      const rate =
        (30 + 38 * Math.abs(steerTarget)) *
        (0.85 + this.stats.driftFactor * 0.15) *
        this.stats.driftChargeMultiplier;
      this.driftCharge = Math.min(100, this.driftCharge + rate * dt);
      this.nitro = Math.min(
        100,
        this.nitro + dt * 14 * this.stats.nitroEfficiency * (0.6 + Math.abs(steerTarget)),
      );
      vForward *= Math.exp(-0.16 * dt);
    }

    // ---- Nitro ---------------------------------------------------
    this.isNitroActive = input.nitro && this.nitro > 0.2 && vForward > 4;
    if (this.isNitroActive) {
      this.nitro = Math.max(0, this.nitro - dt * (26 / this.stats.nitroEfficiency));
      this.nitroTimer += dt;
    } else {
      this.nitroTimer = 0;
    }
    if (this.boostTimer > 0) {
      this.boostTimer = Math.max(0, this.boostTimer - dt);
      if (this.boostTimer === 0) this.boostPower = 0;
    }
    this.isBoosting = this.isNitroActive || this.boostTimer > 0;

    // ---- Engine / brake -----------------------------------------
    const maxForward = this.maxSpeed;
    if (this.throttle > 0.01) {
      if (vForward >= -0.5) {
        const ratio = THREE.MathUtils.clamp(vForward / Math.max(1, maxForward), 0, 1);
        const draft = this.slipstreaming ? 1.12 : 1;
        const force = this.stats.acceleration * draft * (1 - ratio * ratio) * this.throttle;
        vForward += force * dt;
      } else {
        vForward += 34 * dt; // braking out of reverse
      }
    } else if (this.throttle < -0.01) {
      if (vForward > 1.5) {
        vForward -= 40 * dt;
      } else {
        vForward -= 14 * dt;
        vForward = Math.max(vForward, -16);
      }
    } else {
      const rolling = Math.min(Math.abs(vForward), 5.5 * dt);
      vForward -= Math.sign(vForward) * rolling;
      vForward *= Math.exp(-0.08 * dt);
    }

    if (this.isNitroActive) {
      vForward += this.stats.acceleration * 0.85 * dt;
    }
    if (this.boostTimer > 0) {
      vForward += (8 + 10 * this.boostPower) * dt;
    }
    if (vForward > maxForward) {
      vForward -= (vForward - maxForward) * Math.min(1, 2.2 * dt);
    }
    vForward = Math.max(vForward, -17);

    // ---- Steering ------------------------------------------------
    const speedFactor = THREE.MathUtils.clamp(absSpeed / this.stats.maxSpeed, 0, 1);
    const lowSpeed = THREE.MathUtils.clamp(absSpeed / 8, 0, 1);
    const highSpeedGrip = 1 - 0.43 * speedFactor;
    const driftSteer = this.isDrifting ? 1.32 + this.stats.driftFactor * 0.18 : 1;
    const direction = vForward >= 0 ? 1 : -1;
    const yawRate =
      this.steer * this.stats.handling * 0.68 * lowSpeed * highSpeedGrip * driftSteer * direction;
    this.heading += yawRate * dt;

    // Decompose the un-driven velocity in the new chassis frame, then carry
    // the engine delta over as forward thrust. This is what produces sideslip.
    const newFwdX = Math.sin(this.heading);
    const newFwdZ = Math.cos(this.heading);
    const newRightX = Math.cos(this.heading);
    const newRightZ = -Math.sin(this.heading);
    const baseForward = this.velocity.x * newFwdX + this.velocity.y * newFwdZ;
    const engineDelta = vForward - this.velocity.dot(forward);
    vForward = baseForward + engineDelta;
    vLateral = this.velocity.x * newRightX + this.velocity.y * newRightZ;

    const grip =
      (this.isDrifting ? 1.25 : 7.4) *
      this.surfaceGrip *
      this.stats.downforceMultiplier;
    const speedBeforeGrip = Math.hypot(vForward, vLateral);
    vLateral *= Math.exp(-grip * dt);
    // Grip redirects momentum instead of deleting it. This keeps corner exit
    // speed alive and prevents a snap-spin from scrubbing the car to a stop.
    if (!this.isDrifting) {
      const speedAfterGrip = Math.hypot(vForward, vLateral);
      const redirected = Math.max(0, speedBeforeGrip - speedAfterGrip) * 0.85;
      vForward = Math.min(vForward + redirected, maxForward);
    }
    // A touch of outward slide while the handbrake is held.
    if (this.isDrifting) {
      vLateral += -this.steer * 5.5 * dt;
    }

    this.velocity.set(
      newFwdX * vForward + newRightX * vLateral,
      newFwdZ * vForward + newRightZ * vLateral,
    );
    this.speed = vForward;
    this.lateralSpeed = vLateral;

    this.integrate(dt);
  }

  private integrate(dt: number): void {
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.y * dt;

    const projection: TrackProjection = this.track.project(
      this.position.x,
      this.position.z,
      this.lastIndex,
      this.position.y,
    );
    this.lastIndex = projection.index;
    this.previousProgress = this.splineProgress;
    this.splineProgress = projection.progress;
    this.trackLateral = projection.lateral;
    this.position.y =
      projection.height +
      projection.lateral * Math.tan(projection.bank) +
      0.02;

    // Guard rail constraint.
    const limit = this.track.halfWidth + 0.45;
    if (Math.abs(projection.lateral) > limit) {
      const side = Math.sign(projection.lateral);
      TMP_RIGHT.copy(projection.right);
      this.position.x = projection.center.x + TMP_RIGHT.x * side * limit;
      this.position.z = projection.center.z + TMP_RIGHT.z * side * limit;

      const outward = this.velocity.x * TMP_RIGHT.x + this.velocity.y * TMP_RIGHT.z;
      const outwardSigned = outward * side;
      if (outwardSigned > 0) {
        this.velocity.x -= TMP_RIGHT.x * outwardSigned * side * 1.35;
        this.velocity.y -= TMP_RIGHT.z * outwardSigned * side * 1.35;
        this.speed *= 0.985;
        const intensity = THREE.MathUtils.clamp(Math.abs(outwardSigned) / 14 + 0.15, 0.15, 1);
        if (this.collisionCooldown <= 0) {
          this.collisionCooldown = 0.28;
          this.onCollision?.(intensity);
        }
      }
    }
    this.collisionCooldown = Math.max(0, this.collisionCooldown - dt);

    // Pitch follows the local slope of the road, signed by travel direction.
    TMP_FORWARD.copy(projection.tangent);
    const flatDir = this.velocity.x * projection.tangent.x + this.velocity.y * projection.tangent.z;
    const slope = TMP_FORWARD.y * (flatDir >= 0 ? 1 : -1);
    this.pitch = -Math.asin(THREE.MathUtils.clamp(slope, -0.55, 0.55));
  }

  private endDrift(): void {
    if (!this.isDrifting) return;
    this.isDrifting = false;
    const charge = this.driftCharge;
    const ratio = charge / 100;
    if (charge > 8) {
      // A visible corner-exit kick: an immediate forward impulse plus a short
      // overboost window. The impulse makes the reward readable even at
      // low-to-mid speeds.
      const boostMultiplier = this.stats.miniBoostMultiplier;
      this.applyBoost(
        (0.8 + ratio * 0.7) * boostMultiplier,
        (0.7 + ratio * 0.4) * boostMultiplier,
      );
      const kick = (1.2 + ratio * 4.5) * boostMultiplier;
      this.velocity.x += Math.sin(this.heading) * kick;
      this.velocity.y += Math.cos(this.heading) * kick;
      this.nitro = Math.min(
        100,
        this.nitro + charge * 0.15 * this.stats.nitroEfficiency,
      );
      this.onDriftEnd?.(charge);
    }
    this.driftCharge = 0;
  }

  private forward2D(): THREE.Vector3 {
    return TMP_FORWARD.set(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  private right2D(): THREE.Vector3 {
    return TMP_RIGHT.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
  }
}
