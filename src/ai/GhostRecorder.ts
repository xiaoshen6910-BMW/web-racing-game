import * as THREE from 'three';
import type { BestLapRecord, CarConfig, GhostFrame } from '../types/game';
import { CarMesh } from '../core/CarMesh';
import type { TrackPath } from '../core/TrackBuilder';

const SAMPLE_INTERVAL_MS = 45;
const MAX_FRAMES = 5000;

function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

/**
 * Records the player's best lap and replays it as a translucent ghost car.
 * Frames are sampled at ~22 Hz and interpolated during playback.
 */
export class GhostRecorder {
  readonly mesh: CarMesh;

  private readonly track: TrackPath;
  private readonly label: THREE.Sprite;
  private readonly labelTexture: THREE.CanvasTexture;
  private readonly labelMaterial: THREE.SpriteMaterial;
  private bestFrames: GhostFrame[] = [];
  private lapFrames: GhostFrame[] = [];
  private recordAccumulator = 0;
  private playbackIndex = 0;
  private lastProjectionIndex = -1;
  private recording = false;
  private enabled = true;

  constructor(track: TrackPath, config: CarConfig) {
    this.track = track;
    this.mesh = new CarMesh(config, {
      ghost: true,
      accentColor: '#8affff',
      detail: 'simple',
    });
    this.labelTexture = makeGhostLabelTexture();
    this.labelMaterial = new THREE.SpriteMaterial({
      map: this.labelTexture,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      toneMapped: false,
    });
    this.label = new THREE.Sprite(this.labelMaterial);
    this.label.position.set(0, 2.3, -0.1);
    this.label.scale.set(2.5, 0.62, 1);
    this.mesh.group.add(this.label);
    this.mesh.group.visible = false;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.mesh.group.visible = false;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get body(): THREE.Group {
    return this.mesh.group;
  }

  get hasRecord(): boolean {
    return this.bestFrames.length >= 2;
  }

  loadRecord(record: BestLapRecord | null): void {
    this.bestFrames = record?.ghostFrames ?? [];
    this.lastProjectionIndex = -1;
    this.mesh.group.visible = false;
  }

  beginLap(position: THREE.Vector3, heading: number): void {
    this.lapFrames = [];
    this.recordAccumulator = 0;
    this.playbackIndex = 0;
    this.recording = true;
    this.lapFrames.push(makeFrame(0, position, heading));
    this.mesh.group.visible = this.enabled && this.hasRecord;
  }

  setBest(frames: GhostFrame[]): void {
    if (frames.length >= 2) {
      this.bestFrames = frames;
      this.playbackIndex = 0;
    }
  }

  record(dt: number, lapTimeMs: number, position: THREE.Vector3, heading: number): void {
    if (!this.recording) return;
    this.recordAccumulator += dt * 1000;
    if (this.recordAccumulator < SAMPLE_INTERVAL_MS) return;
    this.recordAccumulator %= SAMPLE_INTERVAL_MS;
    if (this.lapFrames.length >= MAX_FRAMES) return;
    this.lapFrames.push(makeFrame(lapTimeMs, position, heading));
  }

  completeLap(lapTimeMs: number, position: THREE.Vector3, heading: number): GhostFrame[] {
    this.recording = false;
    const last = this.lapFrames[this.lapFrames.length - 1];
    if (!last || lapTimeMs - last.time > 5) {
      this.lapFrames.push(makeFrame(lapTimeMs, position, heading));
    }
    return this.lapFrames.slice();
  }

  update(dt: number, lapTimeMs: number): void {
    const frames = this.bestFrames;
    if (!this.enabled || frames.length < 2) {
      this.mesh.group.visible = false;
      return;
    }
    const last = frames[frames.length - 1]!;
    if (lapTimeMs > last.time + 2000) {
      this.mesh.group.visible = false;
      return;
    }
    this.mesh.group.visible = true;

    while (
      this.playbackIndex < frames.length - 1 &&
      frames[this.playbackIndex + 1]!.time <= lapTimeMs
    ) {
      this.playbackIndex++;
    }
    const a = frames[Math.max(0, this.playbackIndex)]!;
    const b = frames[Math.min(frames.length - 1, this.playbackIndex + 1)]!;
    const span = Math.max(1, b.time - a.time);
    const frac = THREE.MathUtils.clamp((lapTimeMs - a.time) / span, 0, 1);
    const x = THREE.MathUtils.lerp(a.x, b.x, frac);
    const y = THREE.MathUtils.lerp(a.y, b.y, frac);
    const z = THREE.MathUtils.lerp(a.z, b.z, frac);
    const heading = a.heading + shortestAngleDelta(a.heading, b.heading) * frac;

    const projection = this.track.project(x, z, this.lastProjectionIndex, y);
    this.lastProjectionIndex = projection.index;
    const pitch = -Math.asin(THREE.MathUtils.clamp(projection.tangent.y, -0.55, 0.55));

    this.mesh.setTransform(new THREE.Vector3(x, y, z), heading, pitch);
    this.mesh.update(dt, {
      speed: 28,
      steer: 0,
      drifting: false,
      nitroActive: false,
      boosting: false,
    });
  }

  hide(): void {
    this.mesh.group.visible = false;
  }

  dispose(): void {
    this.label.removeFromParent();
    this.labelMaterial.dispose();
    this.labelTexture.dispose();
    this.mesh.dispose();
    this.mesh.group.removeFromParent();
    this.mesh.effectsRoot.removeFromParent();
  }
}

function makeGhostLabelTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = 'rgba(4, 28, 34, 0.76)';
  ctx.strokeStyle = 'rgba(105, 247, 255, 0.9)';
  ctx.lineWidth = 3;
  const x = 14;
  const y = 24;
  const w = 484;
  const h = 80;
  const r = 12;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = '#69f7ff';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#e8ffff';
  ctx.font = "700 44px 'Arial Black', Impact, sans-serif";
  ctx.fillText('BEST GHOST', 256, 66);
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(140, 250, 255, 0.9)';
  ctx.fillRect(160, 94, 192, 3);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeFrame(time: number, position: THREE.Vector3, heading: number): GhostFrame {
  return {
    time: Math.round(time),
    x: Math.round(position.x * 100) / 100,
    y: Math.round(position.y * 100) / 100,
    z: Math.round(position.z * 100) / 100,
    heading: Math.round(heading * 1000) / 1000,
  };
}

