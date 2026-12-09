import * as THREE from 'three';

export type CameraMode = 'chase' | 'far' | 'hood';

export interface CameraState {
  drifting: boolean;
  nitroActive: boolean;
  boosting: boolean;
  steer: number;
}

const CAMERA_ORDER: readonly CameraMode[] = ['chase', 'far', 'hood'];
const CAMERA_LABEL: Record<CameraMode, string> = {
  chase: '标准追尾 // CHASE',
  far: '远距追尾 // FAR CHASE',
  hood: '引擎盖 // HOOD CAM',
};

function damp(current: number, target: number, rate: number, dt: number): number {
  return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-rate * dt));
}

function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

/** Chase camera with speed-based FOV, drift swing and collision shake. */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';
  /** Optional world-space clamp applied after springing and before look-at. */
  positionClamp?: (position: THREE.Vector3) => void;

  private readonly position = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private followYaw = 0;
  private shake = 0;
  private fov = 62;
  private baseFov = 60;
  private initialized = false;
  private readonly previousCarPosition = new THREE.Vector3();
  private hasPreviousCarPosition = false;
  private launchTarget = 0;
  private launchWeight = 0;
  private ceremonyFocus: THREE.Vector3 | null = null;

  constructor(aspect: number) {
    this.baseFov = aspect < 0.85 ? 74 : 60;
    this.fov = this.baseFov;
    this.camera = new THREE.PerspectiveCamera(this.baseFov, aspect, 0.1, 6500);
    this.camera.rotation.order = 'YXZ';
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.baseFov = aspect < 0.85 ? 74 : 60;
    this.camera.updateProjectionMatrix();
  }

  cycleMode(): CameraMode {
    const index = CAMERA_ORDER.indexOf(this.mode);
    this.mode = CAMERA_ORDER[(index + 1) % CAMERA_ORDER.length]!;
    return this.mode;
  }

  /** Blend a side-front camera during the grid-girl countdown ceremony. */
  setLaunchCeremony(weight: number, focus?: THREE.Vector3): void {
    this.launchTarget = THREE.MathUtils.clamp(weight, 0, 1);
    if (focus) {
      this.ceremonyFocus = focus.clone();
      // Snap into the framing on the first countdown frame so the flag girl is
      // never stuck off-screen while the chase camera is still easing in.
      if (this.launchTarget > 0 && this.launchWeight < 0.15) {
        this.launchWeight = this.launchTarget;
      }
    } else if (this.launchTarget <= 0) {
      this.ceremonyFocus = null;
    }
  }

  get modeLabel(): string {
    return CAMERA_LABEL[this.mode];
  }

  snapTo(carPosition: THREE.Vector3, heading: number): void {
    this.followYaw = heading;
    this.launchWeight = 0;
    this.ceremonyFocus = null;
    const forward = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
    if (this.mode === 'hood') {
      this.position.copy(carPosition).addScaledVector(forward, -0.2);
      this.position.y += 1.4;
      this.lookTarget.copy(carPosition).addScaledVector(forward, 22);
      this.lookTarget.y += 0.86;
    } else {
      const distance = this.mode === 'far' ? 12.4 : 7.6;
      const height = this.mode === 'far' ? 4.1 : 2.8;
      this.position.copy(carPosition).addScaledVector(forward, -distance);
      this.position.y += height;
      this.lookTarget.copy(carPosition).add(new THREE.Vector3(0, 1.2, 0));
    }
    this.camera.position.copy(this.position);
    this.camera.lookAt(this.lookTarget);
    this.previousCarPosition.copy(carPosition);
    this.hasPreviousCarPosition = true;
    this.shake = 0;
    this.fov = this.baseFov;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.initialized = true;
  }

  addShake(intensity: number): void {
    this.shake = Math.min(1.4, this.shake + intensity * 0.9);
  }

  update(
    dt: number,
    carPosition: THREE.Vector3,
    heading: number,
    speed: number,
    maxSpeed: number,
    state: CameraState,
  ): void {
    dt = THREE.MathUtils.clamp(dt, 0, 0.1);
    const speedRatio = THREE.MathUtils.clamp(Math.abs(speed) / Math.max(1, maxSpeed), 0, 1.4);
    if (this.mode === 'hood') {
      this.followYaw = heading;
    } else {
      this.followYaw += shortestAngle(this.followYaw, heading) * (1 - Math.exp(-4.6 * dt));
    }

    if (!this.initialized) {
      this.snapTo(carPosition, heading);
    }

    // Feed the car's world-space displacement into the rig so the chase
    // distance stays constant at speed instead of the camera trailing far back.
    if (this.hasPreviousCarPosition) {
      const deltaX = carPosition.x - this.previousCarPosition.x;
      const deltaY = carPosition.y - this.previousCarPosition.y;
      const deltaZ = carPosition.z - this.previousCarPosition.z;
      this.position.x += deltaX;
      this.position.y += deltaY;
      this.position.z += deltaZ;
      this.lookTarget.x += deltaX;
      this.lookTarget.y += deltaY;
      this.lookTarget.z += deltaZ;
    }
    this.previousCarPosition.copy(carPosition);
    this.hasPreviousCarPosition = true;

    const forward = new THREE.Vector3(
      Math.sin(this.followYaw),
      0,
      Math.cos(this.followYaw),
    );
    const right = new THREE.Vector3(Math.cos(this.followYaw), 0, -Math.sin(this.followYaw));

    const boostExtra = state.nitroActive ? 1.6 : state.boosting ? 0.8 : 0;
    const swing = state.drifting ? -state.steer * 1.15 : -state.steer * 0.35 * speedRatio;

    let desired: THREE.Vector3;
    let lookDesired: THREE.Vector3;
    let posRate: number;
    let lookRate = 10;
    if (this.mode === 'hood') {
      desired = carPosition.clone().addScaledVector(forward, -0.2);
      desired.y = carPosition.y + 1.4;
      lookDesired = carPosition
        .clone()
        .addScaledVector(forward, 21 + speedRatio * 9)
        .addScaledVector(right, state.steer * 0.9);
      lookDesired.y = carPosition.y + 0.86;
      posRate = 16;
      lookRate = 16;
    } else if (this.mode === 'far') {
      desired = carPosition
        .clone()
        .addScaledVector(forward, -(12.1 + speedRatio * 2.2 + boostExtra))
        .addScaledVector(right, swing);
      desired.y = carPosition.y + 4.0 + speedRatio * 0.7;
      lookDesired = carPosition
        .clone()
        .addScaledVector(forward, 10 + speedRatio * 4.2)
        .addScaledVector(right, swing * 0.3);
      lookDesired.y = carPosition.y + 1.25;
      posRate = state.drifting ? 4.6 : 5.6;
    } else {
      const distance = 7.2 + speedRatio * 1.35 + boostExtra;
      const height = 2.55 + speedRatio * 0.5;
      desired = carPosition
        .clone()
        .addScaledVector(forward, -distance)
        .addScaledVector(right, swing);
      desired.y = carPosition.y + height;
      lookDesired = carPosition
        .clone()
        .addScaledVector(forward, 8 + speedRatio * 3.2)
        .addScaledVector(right, swing * 0.3);
      lookDesired.y = carPosition.y + 1.05;
      posRate = state.drifting ? 5.2 : 6.8;
    }

    this.position.x = damp(this.position.x, desired.x, posRate, dt);
    this.position.y = damp(this.position.y, desired.y, posRate * 0.8, dt);
    this.position.z = damp(this.position.z, desired.z, posRate, dt);

    this.lookTarget.x = damp(this.lookTarget.x, lookDesired.x, lookRate, dt);
    this.lookTarget.y = damp(this.lookTarget.y, lookDesired.y, lookRate * 0.8, dt);
    this.lookTarget.z = damp(this.lookTarget.z, lookDesired.z, lookRate, dt);

    this.launchWeight = damp(this.launchWeight, this.launchTarget, 3.1, dt);
    const launch = this.launchWeight;

    // Collision shake decays quickly and never becomes disorienting.
    this.shake = Math.max(0, this.shake - dt * 2.8);
    const shakeAmount = this.shake * this.shake;
    const jitterX = (Math.random() - 0.5) * shakeAmount * 0.9;
    const jitterY = (Math.random() - 0.5) * shakeAmount * 0.55;

    let cameraX = this.position.x + jitterX;
    let cameraY = this.position.y + jitterY;
    let cameraZ = this.position.z + jitterX * 0.5;
    let lookX = this.lookTarget.x;
    let lookY = this.lookTarget.y;
    let lookZ = this.lookTarget.z;
    if (launch > 0.001 && this.ceremonyFocus) {
      // Stay on the track, just a little closer and to the side of the normal
      // chase rig. This keeps the car in frame and lets the grid girl read from
      // the standard gameplay view without a cutaway.
      const ceremonyPos = carPosition
        .clone()
        .addScaledVector(forward, -4.9)
        .addScaledVector(right, 1.15);
      ceremonyPos.y = carPosition.y + 2.05;
      const ceremonyLook = this.ceremonyFocus.clone();
      ceremonyLook.y -= 0.06;
      cameraX = THREE.MathUtils.lerp(cameraX, ceremonyPos.x, launch);
      cameraY = THREE.MathUtils.lerp(cameraY, ceremonyPos.y, launch);
      cameraZ = THREE.MathUtils.lerp(cameraZ, ceremonyPos.z, launch);
      lookX = THREE.MathUtils.lerp(lookX, ceremonyLook.x, launch);
      lookY = THREE.MathUtils.lerp(lookY, ceremonyLook.y, launch);
      lookZ = THREE.MathUtils.lerp(lookZ, ceremonyLook.z, launch);
    }

    const finalPosition = new THREE.Vector3(cameraX, cameraY, cameraZ);
    this.positionClamp?.(finalPosition);
    this.camera.position.copy(finalPosition);
    this.camera.lookAt(lookX, lookY, lookZ);

    const targetFov =
      this.baseFov - launch * 4 + speedRatio * 11 + (state.nitroActive ? 9 : state.boosting ? 5 : 0);
    this.fov = THREE.MathUtils.clamp(damp(this.fov, targetFov, 3.2, dt), 40, 110);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
