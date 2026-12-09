import type { CarConfig, CarModelId, DriveInput } from '../types/game';
import type { TrackPath } from '../core/TrackBuilder';

export interface BotProfile {
  name: string;
  model: CarModelId;
  maxSpeed: number;
  acceleration: number;
  handling: number;
  driftFactor: number;
  paint: string;
  accent: string;
  skill: number; // 0..1 — cornering bravery and speed accuracy
  baseOffset: number; // preferred lane offset in metres
  archetype: CarConfig['archetype'];
}

/** Five rivals with distinct paint and performance envelopes. */
export const BOT_PROFILES: readonly BotProfile[] = [
  {
    name: 'VIPER',
    model: 'm3-gtr',
    maxSpeed: 70,
    acceleration: 28,
    handling: 2.5,
    driftFactor: 1.08,
    paint: '#ff4d4d',
    accent: '#ffc2c2',
    skill: 0.93,
    baseOffset: 1.4,
    archetype: 'SPEED',
  },
  {
    name: 'GHOST-9',
    model: 'r8-v10',
    maxSpeed: 68,
    acceleration: 27,
    handling: 2.65,
    driftFactor: 1.12,
    paint: '#7c4dff',
    accent: '#c9b8ff',
    skill: 0.9,
    baseOffset: -1.6,
    archetype: 'BALANCED',
  },
  {
    name: 'AKIRA',
    model: 'nsx-r92',
    maxSpeed: 66,
    acceleration: 28,
    handling: 2.8,
    driftFactor: 1.22,
    paint: '#39ff88',
    accent: '#c5ffdd',
    skill: 0.88,
    baseOffset: 3.2,
    archetype: 'DRIFT',
  },
  {
    name: 'NOVA',
    model: 'amg-gt',
    maxSpeed: 67,
    acceleration: 26.5,
    handling: 2.55,
    driftFactor: 1.08,
    paint: '#ff8a00',
    accent: '#ffe0b0',
    skill: 0.85,
    baseOffset: -3.2,
    archetype: 'SPEED',
  },
  {
    name: 'RAPTOR',
    model: 'f40-scuderia',
    maxSpeed: 65,
    acceleration: 27,
    handling: 2.6,
    driftFactor: 1.18,
    paint: '#31a8ff',
    accent: '#c3e8ff',
    skill: 0.82,
    baseOffset: 0,
    archetype: 'DRIFT',
  },
];

export interface BotSelfState {
  x: number;
  z: number;
  heading: number;
  speed: number; // forward speed (m/s)
  progress: number;
  lateral: number;
  nitro: number;
  lap: number;
}

export interface BotSensor {
  name: string;
  progress: number;
  lateral: number;
  speed: number;
  lap: number;
}

function wrapAngle(angle: number): number {
  let value = angle % (Math.PI * 2);
  if (value > Math.PI) value -= Math.PI * 2;
  if (value < -Math.PI) value += Math.PI * 2;
  return value;
}

function wrapProgressDelta(delta: number): number {
  if (delta > 0.5) return delta - 1;
  if (delta < -0.5) return delta + 1;
  return delta;
}

/**
 * Spline-following AI. It picks a point ahead on the centreline, uses
 * curvature look-ahead to brake early for corners, and shifts its lane
 * when another racer blocks the way.
 */
export class BotDriver {
  readonly config: CarConfig;
  readonly profile: BotProfile;

  private lateralOffset = 0;
  private nitroBurst = 0;
  private nitroCooldown = 0;
  private stuckTime = 0;
  private recoveryTime = 0;

  constructor(profile: BotProfile, index: number) {
    this.profile = profile;
    this.config = {
      id: `bot-${index}`,
      name: profile.name,
      model: profile.model,
      archetype: profile.archetype,
      baseMaxSpeed: profile.maxSpeed,
      baseAcceleration: profile.acceleration,
      baseHandling: profile.handling,
      driftFactor: profile.driftFactor,
      primaryColor: profile.paint,
      accentColor: profile.accent,
      unlockCost: 0,
      group: 'STREET',
      description: '',
      advantageTag: '',
      recommendedTracks: [],
    };
  }

  reset(startLateral: number): void {
    this.lateralOffset = startLateral;
    this.nitroBurst = 0;
    this.nitroCooldown = 0;
    this.stuckTime = 0;
    this.recoveryTime = 0;
  }

  getInput(dt: number, track: TrackPath, self: BotSelfState, sensors: BotSensor[]): DriveInput {
    const maxSpeed = this.config.baseMaxSpeed;
    const speed = Math.max(0, self.speed);

    // ---- Lane choice / overtaking ---------------------------------
    const maxOffset = Math.max(2, track.halfWidth - 2.1);
    let desiredOffset = this.profile.baseOffset;
    let blockedSpeed = Infinity;
    for (const other of sensors) {
      if (other.name === this.profile.name) continue;
      if (other.lap !== self.lap) continue;
      const dp = wrapProgressDelta(other.progress - self.progress);
      const aheadMeters = dp * track.length;
      if (aheadMeters <= 0 || aheadMeters > 32) continue;
      const lateralGap = other.lateral - this.lateralOffset;
      if (Math.abs(lateralGap) > 3.5) continue;
      if (aheadMeters < 16) {
        // Prefer the side with the most room left on track.
        const side = other.lateral > 0 ? -1 : 1;
        const candidate = other.lateral + side * 3.6;
        desiredOffset =
          Math.abs(candidate) <= maxOffset
            ? candidate
            : other.lateral - side * 3.6;
      } else {
        desiredOffset = other.lateral + (other.lateral >= 0 ? -3.2 : 3.2);
      }
      if (aheadMeters < 9 && other.speed < speed + 1) {
        blockedSpeed = Math.max(8, other.speed + 0.8);
      }
    }
    desiredOffset = Math.min(maxOffset, Math.max(-maxOffset, desiredOffset));
    const offsetStep = 3.2 * dt;
    this.lateralOffset += Math.max(
      -offsetStep,
      Math.min(offsetStep, desiredOffset - this.lateralOffset),
    );

    // ---- Steering toward a look-ahead point -----------------------
    const lookAhead = 9 + speed * 0.33;
    const lookFrame = track.frameAt(self.progress + lookAhead / track.length);
    const targetX = lookFrame.position.x + lookFrame.right.x * this.lateralOffset;
    const targetZ = lookFrame.position.z + lookFrame.right.z * this.lateralOffset;
    const desiredHeading = Math.atan2(targetX - self.x, targetZ - self.z);
    const steerError = wrapAngle(desiredHeading - self.heading);
    const steer = Math.max(-1, Math.min(1, steerError * 2.8));

    // ---- Corner speed / braking profile ---------------------------
    const aLat = 19 + this.profile.skill * 11;
    const brakeAccel = 26;
    let targetSpeed = maxSpeed;
    const distances = [0, 10, 22, 38, 58, 82, 110];
    for (const distance of distances) {
      let curvature = 0;
      for (const windowOffset of [-3, 0, 3]) {
        const frame = track.frameAt(self.progress + (distance + windowOffset) / track.length);
        curvature = Math.max(curvature, Math.abs(frame.curvature));
      }
      const cornerSpeed =
        curvature > 1e-5 ? Math.min(maxSpeed, Math.sqrt(aLat / curvature)) : maxSpeed;
      const allowedNow = Math.sqrt(cornerSpeed * cornerSpeed + 2 * brakeAccel * distance);
      targetSpeed = Math.min(targetSpeed, allowedNow);
    }
    targetSpeed = Math.min(targetSpeed, maxSpeed * 0.97, blockedSpeed);
    targetSpeed = Math.max(targetSpeed, 11);

    let throttle = 0;
    const speedError = targetSpeed - self.speed;
    if (speedError > 2) throttle = 1;
    else if (speedError < -1.5) throttle = -1;
    else throttle = 0.35;

    // ---- Nitro on straights ---------------------------------------
    this.nitroCooldown = Math.max(0, this.nitroCooldown - dt);
    let straightness = 0;
    for (const distance of [15, 35, 60, 90]) {
      const frame = track.frameAt(self.progress + distance / track.length);
      straightness = Math.max(straightness, Math.abs(frame.curvature));
    }
    const canUseNitro =
      self.nitro > 24 &&
      straightness < 0.0022 &&
      targetSpeed > maxSpeed * 0.86 &&
      this.nitroCooldown <= 0;
    if (canUseNitro && this.nitroBurst <= 0) {
      this.nitroBurst = 1.25;
      this.nitroCooldown = 4.2;
    }
    if (this.nitroBurst > 0) this.nitroBurst -= dt;
    const nitro = this.nitroBurst > 0;

    // ---- Unstuck recovery -----------------------------------------
    if (speed < 1.5) this.stuckTime += dt;
    else this.stuckTime = 0;
    if (this.stuckTime > 1.2) {
      this.recoveryTime = 0.9;
      this.stuckTime = 0;
    }
    if (this.recoveryTime > 0) {
      this.recoveryTime -= dt;
      return {
        throttle: -1,
        steer: self.lateral >= 0 ? -0.9 : 0.9,
        drift: false,
        nitro: false,
      };
    }

    return { throttle, steer, drift: false, nitro };
  }
}
