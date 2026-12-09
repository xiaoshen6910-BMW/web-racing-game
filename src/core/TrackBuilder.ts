import * as THREE from 'three';
import type { TrackBiome, TrackConfig, TrackScenery, WeatherType } from '../types/game';

const UP = new THREE.Vector3(0, 1, 0);
const DASH = new THREE.Color('#c6d9e8');

/* ------------------------------------------------------------------ */
/*  Track path: arc-length sampled centreline + right vectors          */
/* ------------------------------------------------------------------ */

export interface TrackFrame {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  flatTangent: THREE.Vector3;
  right: THREE.Vector3;
  curvature: number;
  progress: number;
  /** Road cross-section bank in radians; positive raises the right edge. */
  bank: number;
}

export interface TrackProjection {
  progress: number;
  distance: number;
  lateral: number;
  height: number;
  bank: number;
  index: number;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  center: THREE.Vector3;
}

export interface BoostPad {
  progress: number;
  position: THREE.Vector3;
  right: THREE.Vector3;
  tangent: THREE.Vector3;
  mesh: THREE.Mesh;
}

export class TrackPath {
  readonly config: TrackConfig;
  readonly curve: THREE.CatmullRomCurve3;
  readonly frames: TrackFrame[] = [];
  readonly count: number;
  readonly length: number;
  readonly stepLength: number;
  readonly halfWidth: number;

  constructor(config: TrackConfig) {
    this.config = config;
    this.halfWidth = config.roadWidth / 2;
    const startIndex = config.startControlIndex ?? 0;
    const ordered = [
      ...config.controlPoints.slice(startIndex),
      ...config.controlPoints.slice(0, startIndex),
    ];
    this.curve = new THREE.CatmullRomCurve3(
      ordered.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
      true,
      'centripetal',
      0.5,
    );
    this.curve.arcLengthDivisions = 2400;
    this.length = this.curve.getLength();
    this.count = Math.max(1200, Math.round(this.length * 1.4));
    this.stepLength = this.length / this.count;

    const raw: THREE.Vector3[] = [];
    for (let i = 0; i < this.count; i++) {
      raw.push(this.curve.getPointAt(i / this.count));
    }

    for (let i = 0; i < this.count; i++) {
      const prev = raw[(i - 1 + this.count) % this.count]!;
      const next = raw[(i + 1) % this.count]!;
      const tangent = new THREE.Vector3().subVectors(next, prev);
      if (tangent.lengthSq() < 1e-8) tangent.set(0, 0, 1);
      tangent.normalize();
      const flatTangent = new THREE.Vector3(tangent.x, 0, tangent.z);
      if (flatTangent.lengthSq() < 1e-6) flatTangent.set(0, 0, 1);
      flatTangent.normalize();
      const right = new THREE.Vector3().crossVectors(UP, tangent).normalize();
      this.frames.push({
        position: raw[i]!,
        tangent,
        flatTangent,
        right,
        curvature: 0,
        progress: i / this.count,
        bank: 0,
      });
    }

    // Signed curvature from the change of tangent over arc length.
    for (let i = 0; i < this.count; i++) {
      const ahead = this.frames[(i + 6) % this.count]!;
      const behind = this.frames[(i - 6 + this.count) % this.count]!;
      const cross = behind.tangent.x * ahead.tangent.z - behind.tangent.z * ahead.tangent.x;
      const dot = THREE.MathUtils.clamp(behind.tangent.dot(ahead.tangent), -1, 1);
      const angle = Math.atan2(cross, dot);
      this.frames[i]!.curvature = angle / (this.stepLength * 12);
    }

    // Bank only the explicitly authored corner ranges. A smooth cosine falloff
    // avoids a hard kink at the entry/exit of a banked section.
    for (const corner of config.bankedCorners ?? []) {
      const span = Math.max(0.001, corner.span) * this.count;
      const centerIndex = this.wrapProgress(corner.progress) * this.count;
      for (let i = 0; i < this.count; i++) {
        let delta = Math.abs(i - centerIndex);
        delta = Math.min(delta, this.count - delta);
        if (delta >= span) continue;
        const t = delta / span;
        const falloff = 0.5 + 0.5 * Math.cos(t * Math.PI);
        this.frames[i]!.bank += corner.angle * falloff;
      }
    }
    for (const frame of this.frames) {
      frame.bank = THREE.MathUtils.clamp(frame.bank, -0.34, 0.34);
    }
  }

  /** Height of the banked road surface at a lateral offset. */
  surfaceHeight(frame: TrackFrame, lateral: number): number {
    return frame.position.y + lateral * Math.tan(frame.bank);
  }

  wrapProgress(progress: number): number {
    return ((progress % 1) + 1) % 1;
  }

  frameAt(progress: number): TrackFrame {
    const idx = Math.floor(this.wrapProgress(progress) * this.count) % this.count;
    return this.frames[idx]!;
  }

  pointAt(progress: number): THREE.Vector3 {
    return this.frameAt(progress).position;
  }

  distanceAt(progress: number): number {
    return this.wrapProgress(progress) * this.length;
  }

  /**
   * Fast nearest-point projection, using the previous sample as a hint.
   * A supplied world Y disambiguates the two levels of a figure-8 crossing.
   */
  project(x: number, z: number, hintIndex = -1, y = Number.NaN): TrackProjection {
    let best = -1;
    let bestDistSq = Infinity;
    const hasHeight = Number.isFinite(y);
    const heightWeight = 5;

    const consider = (index: number): void => {
      const p = this.frames[index]!.position;
      const dx = x - p.x;
      const dz = z - p.z;
      const dy = hasHeight ? y - p.y : 0;
      const d = dx * dx + dz * dz + dy * dy * heightWeight;
      if (d < bestDistSq) {
        bestDistSq = d;
        best = index;
      }
    };

    if (hintIndex >= 0) {
      const radius = 110;
      for (let k = -radius; k <= radius; k++) {
        consider((hintIndex + k + this.count) % this.count);
      }
      if (bestDistSq > 60 * 60) {
        for (let i = 0; i < this.count; i += 3) consider(i);
      }
    } else {
      for (let i = 0; i < this.count; i += 3) consider(i);
    }

    for (let k = -3; k <= 3; k++) consider((best + k + this.count) % this.count);

    const frame = this.frames[best]!;
    const dx = x - frame.position.x;
    const dz = z - frame.position.z;
    const lateral = dx * frame.right.x + dz * frame.right.z;
    const along = dx * frame.flatTangent.x + dz * frame.flatTangent.z;
    const offset = THREE.MathUtils.clamp(along / this.stepLength, -1.5, 1.5);
    const rawT = best + offset;
    let t = rawT;
    if (t < 0) t += this.count;
    if (t >= this.count) t -= this.count;
    const i0 = Math.floor(t) % this.count;
    const i1 = (i0 + 1) % this.count;
    const frac = t - Math.floor(t);
    const height = THREE.MathUtils.lerp(
      this.frames[i0]!.position.y,
      this.frames[i1]!.position.y,
      frac,
    );
    const bank = THREE.MathUtils.lerp(this.frames[i0]!.bank, this.frames[i1]!.bank, frac);
    const progress = ((rawT / this.count) % 1 + 1) % 1;
    const center = new THREE.Vector3()
      .lerpVectors(this.frames[i0]!.position, this.frames[i1]!.position, frac);

    return {
      progress,
      distance: progress * this.length,
      lateral,
      height,
      bank,
      index: best,
      tangent: frame.tangent,
      right: frame.right,
      center,
    };
  }

  /**
   * QA-only topology scan. A legal flat circuit must have no non-adjacent
   * segment intersections and no near-overlap narrower than roadWidth + 14 m.
   * The two authored flyover circuits instead need a >= 9 m vertical split at
   * every self-crossing.
   */
  auditTopology(sampleCount = 480, extraClearance = 14): {
    crossings: number;
    unsafeCrossings: number;
    nearOverlaps: number;
    minimumHorizontalGap: number;
    closedLoopGap: number;
  } {
    const samples: { x: number; y: number; z: number }[] = [];
    const step = Math.max(1, Math.floor(this.count / Math.max(80, sampleCount)));
    for (let i = 0; i < this.count; i += step) {
      const frame = this.frames[i]!;
      samples.push({
        x: frame.position.x,
        y: frame.position.y,
        z: frame.position.z,
      });
    }
    const n = samples.length;
    const cross = (
      a: { x: number; z: number },
      b: { x: number; z: number },
      c: { x: number; z: number },
    ): number => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
    const intersects = (
      a: { x: number; z: number },
      b: { x: number; z: number },
      c: { x: number; z: number },
      d: { x: number; z: number },
    ): boolean => {
      const d1 = cross(a, b, c);
      const d2 = cross(a, b, d);
      const d3 = cross(c, d, a);
      const d4 = cross(c, d, b);
      return (
        ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
        ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
      );
    };
    const intersectionT = (
      a: { x: number; z: number },
      b: { x: number; z: number },
      c: { x: number; z: number },
      d: { x: number; z: number },
    ): number => {
      const rx = b.x - a.x;
      const rz = b.z - a.z;
      const sx = d.x - c.x;
      const sz = d.z - c.z;
      const denominator = rx * sz - rz * sx;
      if (Math.abs(denominator) < 1e-9) return 0.5;
      return ((c.x - a.x) * sz - (c.z - a.z) * sx) / denominator;
    };
    const pointSegmentDistanceSq = (
      p: { x: number; z: number },
      a: { x: number; z: number },
      b: { x: number; z: number },
    ): number => {
      const vx = b.x - a.x;
      const vz = b.z - a.z;
      const lengthSq = vx * vx + vz * vz;
      const t = lengthSq
        ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / lengthSq))
        : 0;
      const dx = p.x - (a.x + vx * t);
      const dz = p.z - (a.z + vz * t);
      return dx * dx + dz * dz;
    };
    const segmentDistance = (
      a: { x: number; z: number },
      b: { x: number; z: number },
      c: { x: number; z: number },
      d: { x: number; z: number },
    ): number =>
      Math.sqrt(
        Math.min(
          pointSegmentDistanceSq(a, c, d),
          pointSegmentDistanceSq(b, c, d),
          pointSegmentDistanceSq(c, a, b),
          pointSegmentDistanceSq(d, a, b),
        ),
      );

    let crossings = 0;
    let unsafeCrossings = 0;
    let nearOverlaps = 0;
    let minimumHorizontalGap = Infinity;
    const admission = this.config.roadWidth + extraClearance;
    const skip = Math.max(12, Math.floor(n * 0.035));
    for (let i = 0; i < n; i++) {
      const a = samples[i]!;
      const b = samples[(i + 1) % n]!;
      for (let j = i + 1; j < n; j++) {
        const gap = Math.min(j - i, n - (j - i));
        if (gap < skip) continue;
        const c = samples[j]!;
        const d = samples[(j + 1) % n]!;
        let separatedVertically = false;
        if (intersects(a, b, c, d)) {
          crossings++;
          const t = intersectionT(a, b, c, d);
          const s = intersectionT(c, d, a, b);
          const y1 = a.y + (b.y - a.y) * t;
          const y2 = c.y + (d.y - c.y) * s;
          const low = Math.min(y1, y2);
          const high = Math.max(y1, y2);
          separatedVertically = low <= 0.35 && high >= 9 && high - low >= 9;
          if (!this.config.overpass || !separatedVertically) unsafeCrossings++;
        }
        if (this.config.overpass) continue;
        const distance = segmentDistance(a, b, c, d);
        minimumHorizontalGap = Math.min(minimumHorizontalGap, distance);
        if (distance < admission) nearOverlaps++;
      }
    }
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    return {
      crossings,
      unsafeCrossings,
      nearOverlaps,
      minimumHorizontalGap: Number.isFinite(minimumHorizontalGap)
        ? minimumHorizontalGap
        : Infinity,
      closedLoopGap: Math.hypot(first.x - last.x, first.z - last.z),
    };
  }

  /** Sampled outline in world XZ, used by the minimap and menu previews. */
  getOutline(count = 160): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    const step = Math.max(1, Math.floor(this.count / count));
    for (let i = 0; i < this.count; i += step) {
      const p = this.frames[i]!.position;
      out.push({ x: p.x, z: p.z });
    }
    return out;
  }
}

/* ------------------------------------------------------------------ */
/*  Global track-clearance probe                                       */
/* ------------------------------------------------------------------ */

export interface TrackClearanceHit {
  distance: number;
  roadY: number;
  center: THREE.Vector3;
  right: THREE.Vector3;
  tangent: THREE.Vector3;
  frameIndex: number;
  progress: number;
}

/**
 * Spatial hash over every closed-loop track segment. It is deliberately
 * segment-based (not vertex-only) so terrain, pillars and props are tested
 * against the whole asphalt ribbon even at figure-8 crossings.
 */
export class TrackClearance {
  readonly path: TrackPath;
  readonly halfWidth: number;
  private readonly cellSize = 32;
  private readonly cells = new Map<string, number[]>();

  constructor(path: TrackPath) {
    this.path = path;
    this.halfWidth = path.halfWidth;
    for (let i = 0; i < path.count; i++) {
      const p = path.frames[i]!.position;
      const key = this.cellKey(Math.floor(p.x / this.cellSize), Math.floor(p.z / this.cellSize));
      const bucket = this.cells.get(key);
      if (bucket) bucket.push(i);
      else this.cells.set(key, [i]);
    }
  }

  private cellKey(ix: number, iz: number): string {
    return `${ix}:${iz}`;
  }

  private scanSegments(
    x: number,
    z: number,
    maxDistance: number,
    visit: (distance: number, roadY: number, index: number, t: number) => void,
  ): void {
    const extent = Math.ceil((maxDistance + this.cellSize) / this.cellSize);
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const seen = new Set<number>();
    for (let ix = cx - extent; ix <= cx + extent; ix++) {
      for (let iz = cz - extent; iz <= cz + extent; iz++) {
        const bucket = this.cells.get(this.cellKey(ix, iz));
        if (!bucket) continue;
        for (const index of bucket) {
          if (seen.has(index)) continue;
          seen.add(index);
          const a = this.path.frames[index]!;
          const b = this.path.frames[(index + 1) % this.path.count]!;
          const ex = b.position.x - a.position.x;
          const ez = b.position.z - a.position.z;
          const lenSq = ex * ex + ez * ez;
          if (lenSq < 1e-8) continue;
          const t = THREE.MathUtils.clamp(
            ((x - a.position.x) * ex + (z - a.position.z) * ez) / lenSq,
            0,
            1,
          );
          const px = a.position.x + ex * t;
          const pz = a.position.z + ez * t;
          const dx = x - px;
          const dz = z - pz;
          const distance = Math.sqrt(dx * dx + dz * dz);
          if (distance > maxDistance) continue;
          const bank = THREE.MathUtils.lerp(a.bank, b.bank, t);
          const centerY = THREE.MathUtils.lerp(a.position.y, b.position.y, t);
          const rx = THREE.MathUtils.lerp(a.right.x, b.right.x, t);
          const rz = THREE.MathUtils.lerp(a.right.z, b.right.z, t);
          const rLen = Math.max(1e-5, Math.sqrt(rx * rx + rz * rz));
          const lateral = (dx * rx + dz * rz) / rLen;
          const roadY = centerY + lateral * Math.tan(bank);
          visit(distance, roadY, index, t);
        }
      }
    }
  }

  query(x: number, z: number, maxDistance: number): TrackClearanceHit | null {
    let bestDistance = Infinity;
    let bestIndex = -1;
    let bestT = 0;
    this.scanSegments(x, z, maxDistance, (distance, _roadY, index, t) => {
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
        bestT = t;
      }
    });
    if (bestIndex < 0) return null;
    const a = this.path.frames[bestIndex]!;
    const b = this.path.frames[(bestIndex + 1) % this.path.count]!;
    const center = new THREE.Vector3().lerpVectors(a.position, b.position, bestT);
    const right = new THREE.Vector3().lerpVectors(a.right, b.right, bestT).normalize();
    const tangent = new THREE.Vector3().lerpVectors(a.flatTangent, b.flatTangent, bestT).normalize();
    const dx = x - center.x;
    const dz = z - center.z;
    const lateral = dx * right.x + dz * right.z;
    const bank = THREE.MathUtils.lerp(a.bank, b.bank, bestT);
    return {
      distance: bestDistance,
      roadY: center.y + lateral * Math.tan(bank),
      center,
      right,
      tangent,
      frameIndex: bestIndex,
      progress: ((bestIndex + bestT) / this.path.count) % 1,
    };
  }

  /** Lowest nearby asphalt surface; used to trench terrain under every road. */
  lowestRoadY(x: number, z: number, maxDistance: number): number | null {
    let lowest = Infinity;
    this.scanSegments(x, z, maxDistance, (_distance, roadY) => {
      if (roadY < lowest) lowest = roadY;
    });
    return Number.isFinite(lowest) ? lowest : null;
  }

  isClear(x: number, z: number, extraClearance: number): boolean {
    const limit = this.halfWidth + extraClearance;
    const hit = this.query(x, z, limit + 0.02);
    return hit === null || hit.distance > limit;
  }

  /** Clearance against only roads below a column's top (never the deck it supports). */
  isClearBelow(x: number, z: number, extraClearance: number, maxSurfaceY: number): boolean {
    const limit = this.halfWidth + extraClearance;
    let blocked = false;
    this.scanSegments(x, z, limit + 0.02, (_distance, roadY) => {
      if (roadY < maxSurfaceY - 0.5) blocked = true;
    });
    return !blocked;
  }

  nearestLowerRoad(
    x: number,
    z: number,
    maxDistance: number,
    maxSurfaceY: number,
  ): TrackClearanceHit | null {
    let bestDistance = Infinity;
    let bestIndex = -1;
    let bestT = 0;
    this.scanSegments(x, z, maxDistance, (distance, roadY, index, t) => {
      if (roadY >= maxSurfaceY - 0.5) return;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
        bestT = t;
      }
    });
    if (bestIndex < 0) return null;
    const a = this.path.frames[bestIndex]!;
    const b = this.path.frames[(bestIndex + 1) % this.path.count]!;
    const center = new THREE.Vector3().lerpVectors(a.position, b.position, bestT);
    const right = new THREE.Vector3().lerpVectors(a.right, b.right, bestT).normalize();
    const tangent = new THREE.Vector3().lerpVectors(a.flatTangent, b.flatTangent, bestT).normalize();
    const bank = THREE.MathUtils.lerp(a.bank, b.bank, bestT);
    const dx = x - center.x;
    const dz = z - center.z;
    return {
      distance: bestDistance,
      roadY: center.y + (dx * right.x + dz * right.z) * Math.tan(bank),
      center,
      right,
      tangent,
      frameIndex: bestIndex,
      progress: ((bestIndex + bestT) / this.path.count) % 1,
    };
  }
}

/* ------------------------------------------------------------------ */
/*  Procedural texture helpers (no external assets)                    */
/* ------------------------------------------------------------------ */

function createCanvas(size: number, height = size): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = height;
  return canvas;
}

function makeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  colorSpace = true,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = 8;
  if (colorSpace) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function makeAsphaltTexture(roadColor: string): THREE.CanvasTexture {
  const canvas = createCanvas(256);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = roadColor;
  ctx.fillRect(0, 0, 256, 256);
  let seed = 92731;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 5200; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const s = rand() * 1.8 + 0.4;
    const light = rand() > 0.55;
    ctx.fillStyle = light ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.18)';
    ctx.fillRect(x, y, s, s);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.022)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    const y = rand() * 256;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y + rand() * 8 - 4);
    ctx.stroke();
  }
  return makeTexture(canvas);
}

function makeCheckerTexture(): THREE.CanvasTexture {
  const canvas = createCanvas(128);
  const ctx = canvas.getContext('2d')!;
  const cell = 16;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f4f8ff' : '#0a0a12';
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  return makeTexture(canvas, 8, 2);
}

function makeWindowTexture(primary: boolean): THREE.CanvasTexture {
  const canvas = createCanvas(128, 256);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#060812';
  ctx.fillRect(0, 0, 128, 256);
  ctx.strokeStyle = 'rgba(80, 120, 180, 0.18)';
  ctx.lineWidth = 2;
  ctx.strokeRect(3, 3, 122, 250);
  let seed = primary ? 1337 : 48151;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const colors = primary
    ? ['#00f0ff', '#61f7ff', '#ff2a85']
    : ['#ffb347', '#ff7a45', '#ffe08a'];
  for (let y = 14; y < 244; y += 14) {
    for (let x = 10; x < 118; x += 12) {
      if (rand() > 0.42) {
        const color = colors[Math.floor(rand() * colors.length)]!;
        ctx.shadowColor = color;
        ctx.shadowBlur = 6;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.35 + rand() * 0.55;
        ctx.fillRect(x, y, 7, 5);
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  return makeTexture(canvas);
}

function makeDayWindowTexture(primary: boolean): THREE.CanvasTexture {
  const canvas = createCanvas(128, 256);
  const ctx = canvas.getContext('2d')!;
  const base = primary ? '#93a9bd' : '#a8b6bf';
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 128, 256);
  const glass = primary ? ['#bfd8e8', '#87a8bd', '#d9e8f1'] : ['#c7d9e2', '#9db1bd', '#e3edf2'];
  ctx.fillStyle = 'rgba(38,58,76,0.6)';
  for (let x = 0; x < 128; x += 16) ctx.fillRect(x, 0, 3, 256);
  for (let y = 0; y < 256; y += 18) ctx.fillRect(0, y, 128, 3);
  let seed = primary ? 5521 : 9117;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let y = 4; y < 250; y += 18) {
    for (let x = 4; x < 112; x += 16) {
      ctx.globalAlpha = 0.35 + rand() * 0.55;
      ctx.fillStyle = glass[Math.floor(rand() * glass.length)]!;
      ctx.fillRect(x, y, 10, 11);
    }
  }
  ctx.globalAlpha = 1;
  return makeTexture(canvas);
}

function makeSakuraPetalTexture(): THREE.CanvasTexture {
  const canvas = createCanvas(64);
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.translate(32, 32);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, 27);
  ctx.bezierCurveTo(21, 17, 24, -15, 0, -27);
  ctx.bezierCurveTo(-24, -15, -21, 17, 0, 27);
  ctx.closePath();
  ctx.fill();
  // Classic sakura petal notch at the tip.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(0, -27, 6.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

function makeBoostTexture(): THREE.CanvasTexture {
  const canvas = createCanvas(256, 256);
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  ctx.lineWidth = 18;
  ctx.lineCap = 'round';
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = 16;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  for (let row = 0; row < 3; row++) {
    const y = 60 + row * 62;
    ctx.beginPath();
    ctx.moveTo(52, y + 34);
    ctx.lineTo(128, y - 6);
    ctx.lineTo(204, y + 34);
    ctx.stroke();
  }
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0.15)');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  ctx.globalCompositeOperation = 'source-over';
  return makeTexture(canvas);
}

function makeSunTexture(): THREE.CanvasTexture {
  const canvas = createCanvas(512);
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);
  const halo = ctx.createRadialGradient(256, 256, 24, 256, 256, 250);
  halo.addColorStop(0, 'rgba(255,255,244,1)');
  halo.addColorStop(0.16, 'rgba(255,238,176,1)');
  halo.addColorStop(0.3, 'rgba(255,160,58,0.95)');
  halo.addColorStop(0.56, 'rgba(255,102,24,0.22)');
  halo.addColorStop(1, 'rgba(255,90,20,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 512, 512);
  ctx.beginPath();
  ctx.arc(256, 256, 94, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,247,208,0.95)';
  ctx.shadowColor = '#ff9d3d';
  ctx.shadowBlur = 54;
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeDaySunTexture(): THREE.CanvasTexture {
  const canvas = createCanvas(512);
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);
  const halo = ctx.createRadialGradient(256, 256, 18, 256, 256, 252);
  halo.addColorStop(0, 'rgba(255,255,255,1)');
  halo.addColorStop(0.14, 'rgba(255,250,220,1)');
  halo.addColorStop(0.34, 'rgba(255,232,160,0.82)');
  halo.addColorStop(0.64, 'rgba(255,226,150,0.18)');
  halo.addColorStop(1, 'rgba(255,226,150,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 512, 512);
  ctx.beginPath();
  ctx.arc(256, 256, 76, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,244,1)';
  ctx.shadowColor = '#fff3c4';
  ctx.shadowBlur = 46;
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeCloudTexture(): THREE.CanvasTexture {
  const canvas = createCanvas(512, 256);
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);
  const puffs: [number, number, number, number][] = [
    [140, 154, 88, 0.95],
    [225, 124, 112, 1],
    [318, 138, 102, 0.96],
    [380, 166, 72, 0.9],
    [258, 174, 118, 0.92],
    [190, 182, 92, 0.78],
  ];
  for (const [x, y, radius, alpha] of puffs) {
    const gradient = ctx.createRadialGradient(x, y, 4, x, y, radius);
    gradient.addColorStop(0, `rgba(255,255,255,${alpha})`);
    gradient.addColorStop(0.48, `rgba(248,252,255,${alpha * 0.8})`);
    gradient.addColorStop(1, 'rgba(235,247,255,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  return texture;
}

function makeTerrainTexture(
  scenery: TrackScenery,
  biome: TrackBiome = 'CITY',
): THREE.CanvasTexture {
  const size = 256;
  const canvas = createCanvas(size);
  const ctx = canvas.getContext('2d')!;
  const base: Record<TrackScenery, string> = {
    forest: '#526f3a',
    mountain: '#6b5c49',
    harbor: '#c6a975',
    city: '#48515a',
  };
  const biomeBase: Record<TrackBiome, string> = {
    CITY: base.city,
    FOREST: base.forest,
    MOUNTAIN: base.mountain,
    COAST: '#c9ab74',
    PERMANENT: '#536b42',
    ICE: '#eef6ff',
    SNOW: '#e8f0f5',
    SAVANNA: '#bd914c',
    DESERT: '#d9b46e',
  };
  const baseColor = biomeBase[biome] ?? base[scenery];
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);
  let seed = 9271 + biome.charCodeAt(0) * 373 + biome.length * 911;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  if (biome === 'ICE') {
    // Polar ice sheet: blue pressure cracks and wind-polished white facets.
    for (let i = 0; i < 900; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const length = 3 + rand() * 15;
      ctx.strokeStyle = rand() > 0.4
        ? 'rgba(152, 220, 246, 0.25)'
        : 'rgba(255, 255, 255, 0.58)';
      ctx.lineWidth = 0.5 + rand() * 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + length * 0.5, y + (rand() - 0.5) * 3);
      ctx.stroke();
    }
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = 'rgba(186, 239, 255, 0.3)';
      const s = 1 + rand() * 3;
      ctx.fillRect(rand() * size, rand() * size, s, s);
    }
  } else if (biome === 'SNOW') {
    for (let i = 0; i < 1500; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const s = 0.5 + rand() * 1.8;
      ctx.fillStyle = rand() > 0.3
        ? 'rgba(255, 255, 255, 0.5)'
        : 'rgba(164, 203, 218, 0.22)';
      ctx.fillRect(x, y, s, s);
    }
  } else if (biome === 'SAVANNA') {
    for (let i = 0; i < 2400; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.strokeStyle = rand() > 0.45
        ? 'rgba(112, 78, 32, 0.24)'
        : 'rgba(236, 202, 127, 0.3)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(x, y + 2);
      ctx.lineTo(x + (rand() - 0.5) * 3, y - 2 - rand() * 5);
      ctx.stroke();
    }
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = 'rgba(120, 58, 31, 0.16)';
      ctx.beginPath();
      ctx.arc(rand() * size, rand() * size, 2 + rand() * 7, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (biome === 'DESERT') {
    for (let i = 0; i < 140; i++) {
      const y = (i / 140) * size + (rand() - 0.5) * 7;
      ctx.strokeStyle = i % 2
        ? 'rgba(255, 234, 173, 0.27)'
        : 'rgba(146, 101, 44, 0.13)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(size * 0.3, y + 8, size * 0.65, y - 9, size, y + 2);
      ctx.stroke();
    }
  } else if (biome === 'PERMANENT') {
    for (let i = 0; i < 2000; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const h = 1 + rand() * 3.2;
      ctx.strokeStyle = rand() > 0.48
        ? 'rgba(160, 190, 94, 0.24)'
        : 'rgba(34, 61, 27, 0.22)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + rand() * 2 - 1, y - h);
      ctx.stroke();
    }
  } else if (scenery === 'forest') {
    for (let i = 0; i < 2600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const h = 1 + rand() * 4;
      ctx.strokeStyle = rand() > 0.45 ? 'rgba(156,187,92,0.34)' : 'rgba(28,54,22,0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + rand() * 2 - 1, y - h);
      ctx.stroke();
    }
  } else if (scenery === 'mountain') {
    for (let i = 0; i < 1700; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const s = 0.6 + rand() * 2.2;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(186,170,142,0.26)' : 'rgba(35,30,27,0.32)';
      ctx.fillRect(x, y, s, s);
    }
    ctx.strokeStyle = 'rgba(38,32,27,0.24)';
    for (let i = 0; i < 12; i++) {
      ctx.beginPath();
      const y = rand() * size;
      ctx.moveTo(0, y);
      ctx.lineTo(size, y + rand() * 24 - 12);
      ctx.stroke();
    }
  } else if (scenery === 'harbor') {
    for (let i = 0; i < 900; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const s = 0.5 + rand() * 1.6;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,239,190,0.4)' : 'rgba(120,92,48,0.24)';
      ctx.fillRect(x, y, s, s);
    }
    ctx.strokeStyle = 'rgba(131,104,63,0.2)';
    for (let i = 0; i < 18; i++) {
      ctx.beginPath();
      const y = rand() * size;
      ctx.moveTo(0, y);
      ctx.quadraticCurveTo(size / 2, y + rand() * 8 - 4, size, y);
      ctx.stroke();
    }
  } else {
    for (let i = 0; i < 1600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const s = 0.5 + rand() * 2;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(196,206,213,0.2)' : 'rgba(22,29,35,0.28)';
      ctx.fillRect(x, y, s, s);
    }
    ctx.strokeStyle = 'rgba(188,203,214,0.12)';
    for (let i = 0; i <= size; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
  }
  return makeTexture(canvas);
}

function makeChevronFlowTexture(
  direction: 'left' | 'right',
  color: string,
): THREE.CanvasTexture {
  const canvas = createCanvas(512, 96);
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 96);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < 4; i++) {
    const center = 64 + i * 128;
    const flip = direction === 'left' ? -1 : 1;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.strokeStyle = color;
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.moveTo(center - flip * 28, 20);
    ctx.lineTo(center + flip * 24, 48);
    ctx.lineTo(center - flip * 28, 76);
    ctx.stroke();
    ctx.shadowBlur = 5;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(center - flip * 26, 22);
    ctx.lineTo(center + flip * 21, 48);
    ctx.lineTo(center - flip * 26, 74);
    ctx.stroke();
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.set(1.15, 1);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

function makeBrakeBoardTexture(distance: number, accent: string): THREE.CanvasTexture {
  const canvas = createCanvas(512, 384);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f6f2e9';
  ctx.fillRect(0, 0, 512, 384);
  ctx.strokeStyle = '#101216';
  ctx.lineWidth = 18;
  ctx.strokeRect(9, 9, 494, 366);
  const stripe = new THREE.Color(accent);
  ctx.fillStyle = `#${stripe.getHexString()}`;
  ctx.fillRect(9, 9, 494, 56);
  ctx.fillStyle = '#f8fbff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = "700 30px ui-monospace, 'Courier New', monospace";
  ctx.fillText('BRAKE // 刹车', 256, 40);
  ctx.fillStyle = '#11151b';
  ctx.font = "900 190px 'Arial Black', Impact, sans-serif";
  ctx.fillText(String(distance), 256, 226);
  ctx.fillStyle = '#303946';
  ctx.font = "700 24px ui-monospace, 'Courier New', monospace";
  ctx.fillText('METRES', 256, 344);
  return makeTexture(canvas);
}

function makeSignTexture(title: string, subtitle: string, neonColor: string): THREE.CanvasTexture {
  const canvas = createCanvas(1024, 192);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#05030f';
  ctx.fillRect(0, 0, 1024, 192);
  ctx.strokeStyle = neonColor;
  ctx.lineWidth = 6;
  ctx.shadowColor = neonColor;
  ctx.shadowBlur = 24;
  ctx.strokeRect(10, 10, 1004, 172);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2f9ff';
  ctx.font = "700 76px 'Arial Black', Impact, sans-serif";
  ctx.shadowBlur = 26;
  ctx.fillText(title, 512, 82);
  ctx.fillStyle = neonColor;
  ctx.font = "600 32px ui-monospace, 'Courier New', monospace";
  ctx.shadowBlur = 18;
  ctx.fillText(subtitle, 512, 148);
  return makeTexture(canvas);
}

/* ------------------------------------------------------------------ */
/*  Geometry builders                                                   */
/* ------------------------------------------------------------------ */

function buildRibbon(
  path: TrackPath,
  inner: number,
  outer: number,
  lift: number,
  uvScale = 8,
): THREE.BufferGeometry {
  const { frames, count } = path;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const frame = frames[i % count]!;
    const a = frame.position.clone().addScaledVector(frame.right, inner);
    const b = frame.position.clone().addScaledVector(frame.right, outer);
    a.y += lift + inner * Math.tan(frame.bank);
    b.y += lift + outer * Math.tan(frame.bank);
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    const v = (i * path.stepLength) / uvScale;
    uvs.push(0, v, 1, v);
    if (i < count) {
      const base = i * 2;
      indices.push(base, base + 3, base + 1, base, base + 2, base + 3);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  geometry.computeBoundingBox();

  geometry.computeBoundingSphere();
  return geometry;
}

function buildStripeRibbon(
  path: TrackPath,
  inner: number,
  outer: number,
  lift: number,
  stripeLength: number,
  colorA: THREE.Color,
  colorB: THREE.Color,
): THREE.BufferGeometry {
  const { frames, count } = path;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vertex = 0;

  for (let i = 0; i < count; i++) {
    const f0 = frames[i]!;
    const f1 = frames[(i + 1) % count]!;
    const a0 = f0.position.clone().addScaledVector(f0.right, inner);
    const b0 = f0.position.clone().addScaledVector(f0.right, outer);
    const a1 = f1.position.clone().addScaledVector(f1.right, inner);
    const b1 = f1.position.clone().addScaledVector(f1.right, outer);
    a0.y += lift + inner * Math.tan(f0.bank);
    b0.y += lift + outer * Math.tan(f0.bank);
    a1.y += lift + inner * Math.tan(f1.bank);
    b1.y += lift + outer * Math.tan(f1.bank);

    const color = Math.floor((i * path.stepLength) / stripeLength) % 2 === 0 ? colorA : colorB;
    positions.push(
      a0.x, a0.y, a0.z,
      b0.x, b0.y, b0.z,
      b1.x, b1.y, b1.z,
      a0.x, a0.y, a0.z,
      b1.x, b1.y, b1.z,
      a1.x, a1.y, a1.z,
    );
    for (let k = 0; k < 6; k++) colors.push(color.r, color.g, color.b);
    indices.push(vertex, vertex + 2, vertex + 1, vertex + 3, vertex + 5, vertex + 4);
    vertex += 6;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  geometry.computeBoundingBox();

  geometry.computeBoundingSphere();
  return geometry;
}

function buildWall(
  path: TrackPath,
  offset: number,
  baseLift: number,
  height: number,
): THREE.BufferGeometry {
  const { frames, count } = path;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= count; i++) {
    const frame = frames[i % count]!;
    const p = frame.position.clone().addScaledVector(frame.right, offset);
    const surfaceY = p.y + offset * Math.tan(frame.bank);
    positions.push(p.x, surfaceY + baseLift, p.z, p.x, surfaceY + baseLift + height, p.z);
    const v = (i * path.stepLength) / 6;
    uvs.push(v, 0, v, 1);
    if (i < count) {
      const base = i * 2;
      indices.push(base, base + 3, base + 1, base, base + 2, base + 3);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  geometry.computeBoundingBox();

  geometry.computeBoundingSphere();
  return geometry;
}

function buildTerrainShoulder(
  path: TrackPath,
  side: -1 | 1,
  halfWidth: number,
  clearance: TrackClearance,
): THREE.BufferGeometry {
  const { frames, count } = path;
  const offsets = TERRAIN_PROFILE.map(([offset]) => halfWidth + offset);
  const drops = TERRAIN_PROFILE.map(([, drop]) => drop);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rows = offsets.length;

  for (let i = 0; i <= count; i++) {
    const frame = frames[i % count]!;
    for (let r = 0; r < rows; r++) {
      const lateral = side * offsets[r]!;
      const p = frame.position.clone().addScaledVector(frame.right, lateral);
      p.y = frame.position.y + lateral * Math.tan(frame.bank) + drops[r]!;
      // Cut a trench beneath every nearby road, including other levels of a
      // figure-8. The lowest nearby surface wins, so a high shoulder can never
      // bury a lower carriageway.
      const floor = clearance.lowestRoadY(p.x, p.z, halfWidth + 6.0);
      if (floor !== null) p.y = Math.min(p.y, floor - 0.6);
      positions.push(p.x, p.y, p.z);
      uvs.push(r / (rows - 1), (i * path.stepLength) / 22);
    }
    if (i < count) {
      const base = i * rows;
      const next = (i + 1) * rows;
      for (let r = 0; r < rows - 1; r++) {
        const a = base + r;
        const b = base + r + 1;
        const c = next + r;
        const d = next + r + 1;
        if (side > 0) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  geometry.computeBoundingBox();

  geometry.computeBoundingSphere();
  return geometry;
}

function buildDashedCentreLine(path: TrackPath, lift: number): THREE.BufferGeometry {  const positions: number[] = [];
  const indices: number[] = [];
  const dashLength = 4.5;
  const gap = 7.5;
  let vertex = 0;

  for (let distance = 0; distance < path.length - dashLength; distance += dashLength + gap) {
    const progress = distance / path.length;
    const frame = path.frameAt(progress);
    const half = dashLength / 2;
    const width = 0.15;
    const center = frame.position.clone();
    center.y += lift;
    const front = center.clone().addScaledVector(frame.flatTangent, half);
    const back = center.clone().addScaledVector(frame.flatTangent, -half);
    const a = back.clone().addScaledVector(frame.right, -width);
    const b = back.clone().addScaledVector(frame.right, width);
    const c = front.clone().addScaledVector(frame.right, width);
    const d = front.clone().addScaledVector(frame.right, -width);
    positions.push(
      a.x, a.y, a.z,
      b.x, b.y, b.z,
      c.x, c.y, c.z,
      a.x, a.y, a.z,
      c.x, c.y, c.z,
      d.x, d.y, d.z,
    );
    indices.push(vertex, vertex + 2, vertex + 1, vertex + 3, vertex + 5, vertex + 4);
    vertex += 6;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  geometry.computeBoundingBox();

  geometry.computeBoundingSphere();
  return geometry;
}

/* ------------------------------------------------------------------ */
/*  Track view (three.js representation)                               */
/* ------------------------------------------------------------------ */

const GROUND_Y = -8;

/** Lateral verge profile: [offset beyond road edge, relative height]. */
interface TunnelVolume {
  start: number;
  end: number;
  wallOffset: number;
  roofHeight: number;
  arch: boolean;
}

const TERRAIN_PROFILE: readonly [number, number][] = [
  [1.35, -0.12],
  [4, -0.35],
  [7.5, -0.7],
  [12, -1.3],
  [17, -2.1],
  [23, -3.0],
  [30, -4.0],
  [39, -5.2],
  [50, -6.4],
];

export class TrackView {
  readonly config: TrackConfig;
  readonly path: TrackPath;
  private readonly biome: TrackBiome;
  readonly group = new THREE.Group();
  readonly boostPads: BoostPad[] = [];
  readonly neonColor: THREE.Color;
  readonly accentColor: THREE.Color;
  private readonly clearance: TrackClearance;

  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly bridgeRuns: { start: number; count: number }[] = [];
  private readonly tunnelVolumes: TunnelVolume[] = [];
  private roadMaterial: THREE.MeshStandardMaterial | null = null;
  private baseAsphalt: THREE.CanvasTexture | null = null;
  private daylightAsphalt: THREE.CanvasTexture | null = null;
  private wetOverlay: THREE.Mesh | null = null;
  private wetMaterial: THREE.MeshPhysicalMaterial | null = null;
  private skyMaterial: THREE.ShaderMaterial | null = null;
  private cityMaterialA: THREE.MeshStandardMaterial | null = null;
  private cityMaterialB: THREE.MeshStandardMaterial | null = null;
  private cityNightMapA: THREE.Texture | null = null;
  private cityNightMapB: THREE.Texture | null = null;
  private cityDayMapA: THREE.Texture | null = null;
  private cityDayMapB: THREE.Texture | null = null;
  private sunDisc: THREE.Sprite | null = null;
  private daySunDisc: THREE.Sprite | null = null;
  private sunAnchor = new THREE.Vector3();
  private daySunAnchor = new THREE.Vector3();
  private clouds: THREE.Group | null = null;
  private stars: THREE.Points | null = null;
  private terrainMaterial: THREE.MeshStandardMaterial | null = null;
  private shoulderMaterial: THREE.MeshStandardMaterial | null = null;
  private waterMaterial: THREE.MeshStandardMaterial | null = null;
  private hillMaterial: THREE.MeshStandardMaterial | null = null;
  private harborLandMaterial: THREE.MeshStandardMaterial | null = null;
  private readonly terrainShoulders: THREE.Mesh[] = [];
  private readonly harborLandTopY = GROUND_Y + 6;
  private readonly harborShoreX = 0;
  private sakuraPetals: THREE.InstancedMesh | null = null;
  private readonly petalDummy = new THREE.Object3D();
  private readonly sakuraPetalData: {
    baseX: number;
    baseZ: number;
    span: number;
    offset: number;
    fall: number;
    swayAmp: number;
    swaySpeed: number;
    spinSpeed: number;
    phase: number;
    size: number;
  }[] = [];
  private readonly grandstandCrowd: {
    base: THREE.Vector3;
    headBase: THREE.Vector3;
    stickBase: THREE.Vector3;
    phase: number;
    column: number;
    yaw: number;
    standIndex: number;
  }[] = [];
  private readonly grandstandExcitement: number[] = [];
  private readonly grandstandCenters: THREE.Vector3[] = [];
  private readonly grandstandYaws: number[] = [];
  private crowdBodies: THREE.InstancedMesh | null = null;
  private crowdHeads: THREE.InstancedMesh | null = null;
  private crowdSticks: THREE.InstancedMesh | null = null;
  private crowdRibbons: THREE.InstancedMesh | null = null;
  private crowdLevel = 0;
  private crowdProximity = 0;
  private crowdLastTime = 0;
  private crowdCelebrationUntil = 0;
  private readonly confettiPositions = new Float32Array(300 * 3);
  private readonly confettiVelocities = new Float32Array(300 * 3);
  private readonly confettiLives = new Float32Array(300);
  private readonly confettiColors = new Float32Array(300 * 3);
  private readonly ribbonRotation = new Float32Array(300 * 3);
  private readonly ribbonSpin = new Float32Array(300 * 3);
  private readonly ribbonScale = new Float32Array(300 * 3);
  private confettiCursor = 0;
  private confettiTimer = 0;
  private readonly crowdDummy = new THREE.Object3D();
  private readonly ribbonDummy = new THREE.Object3D();
  private daylightKerbs: THREE.Mesh[] = [];
  private neonKerbs: THREE.Mesh[] = [];
  private edgeLineMaterial: THREE.MeshBasicMaterial | null = null;
  private edgeGlowMaterial: THREE.MeshBasicMaterial | null = null;
  private railWallMaterial: THREE.MeshBasicMaterial | null = null;
  private railTopMaterial: THREE.MeshBasicMaterial | null = null;
  private railPostMaterial: THREE.MeshBasicMaterial | null = null;
  private lampGlowMaterial: THREE.MeshBasicMaterial | null = null;
  private weather: WeatherType = 'MIDNIGHT_NEON';
  private readonly chevronFlowMaterials: THREE.MeshBasicMaterial[] = [];
  private snowPoints: THREE.Points | null = null;
  private readonly snowData: {
    x: number;
    y: number;
    z: number;
    speed: number;
    sway: number;
    phase: number;
  }[] = [];
  private readonly auroraMaterials: THREE.ShaderMaterial[] = [];

  constructor(config: TrackConfig) {
    this.config = config;
    this.biome =
      config.biome ??
      (config.snow
        ? 'SNOW'
        : config.scenery === 'harbor'
          ? 'COAST'
          : config.scenery === 'forest'
            ? 'FOREST'
            : config.scenery === 'mountain'
              ? 'MOUNTAIN'
              : config.denseCity
                ? 'CITY'
                : 'PERMANENT');
    this.path = new TrackPath(config);
    this.clearance = new TrackClearance(this.path);
    this.neonColor = new THREE.Color(config.neonColor);
    this.accentColor = new THREE.Color().setHSL((this.neonColor.getHSL({ h: 0, s: 0, l: 0 }).h + 0.55) % 1, 1, 0.58);
    this.build();
  }

  private adoptMaterial<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  private adoptTexture<T extends THREE.Texture>(texture: T): T {
    this.textures.push(texture);
    return texture;
  }

  private isSafePropLocation(x: number, z: number, clearanceRadius: number): boolean {
    return this.clearance.isClear(x, z, clearanceRadius);
  }

  private terrainFloorAt(x: number, z: number): number | null {
    return this.clearance.lowestRoadY(x, z, this.path.halfWidth + 6.0);
  }

  /** Height of the generated verge mesh at a roadside position. */
  private roadsideY(frame: TrackFrame, lateral: number): number {
    const relative = Math.abs(lateral) - this.path.halfWidth;
    let drop = TERRAIN_PROFILE[TERRAIN_PROFILE.length - 1]![1];
    if (relative <= TERRAIN_PROFILE[0]![0]) {
      drop = TERRAIN_PROFILE[0]![1];
    } else {
      for (let i = 0; i < TERRAIN_PROFILE.length - 1; i++) {
        const [offA, dropA] = TERRAIN_PROFILE[i]!;
        const [offB, dropB] = TERRAIN_PROFILE[i + 1]!;
        if (relative <= offB) {
          drop = THREE.MathUtils.lerp(dropA, dropB, (relative - offA) / (offB - offA));
          break;
        }
      }
    }
    const x = frame.position.x + frame.right.x * lateral;
    const z = frame.position.z + frame.right.z * lateral;
    let y = frame.position.y + lateral * Math.tan(frame.bank) + drop;
    const floor = this.terrainFloorAt(x, z);
    if (floor !== null) y = Math.min(y, floor - 0.6);
    return y;
  }

  private build(): void {
    const { config, path } = this;
    const half = path.halfWidth;
    const neon = this.neonColor;
    const group = this.group;

    /* Broad procedural landscape + road shoulders ----------------- */
    const scenery = config.scenery ?? 'city';
    const biome = this.biome;
    const frozen = biome === 'ICE' || biome === 'SNOW';
    const terrainTexture = this.adoptTexture(makeTerrainTexture(scenery, biome));
    terrainTexture.repeat.set(160, 160);
    const terrainMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        map: terrainTexture,
        color:
          biome === 'ICE'
            ? '#f4fbff'
            : biome === 'SNOW'
              ? '#edf6fb'
              : biome === 'SAVANNA'
                ? '#c89a50'
                : biome === 'DESERT'
                  ? '#d9b46e'
                  : biome === 'COAST'
                    ? '#c9ad7a'
                    : biome === 'PERMANENT'
                      ? '#5c744b'
                      : config.snow
                        ? '#e8f2f7'
                        : '#2b3346',
        emissive:
          biome === 'SAVANNA'
            ? '#2c1a0b'
            : biome === 'DESERT'
              ? '#33230a'
              : biome === 'ICE'
                ? '#0b1a28'
                : '#000000',
        emissiveIntensity:
          biome === 'SAVANNA' || biome === 'DESERT' ? 0.42 : biome === 'ICE' ? 0.24 : 0,
        roughness: frozen ? 0.9 : 0.98,
        metalness: 0.02,
      }),
    );
    this.terrainMaterial = terrainMaterial;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), terrainMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = GROUND_Y;
    ground.receiveShadow = false;
    group.add(ground);

    const shoulderTexture = this.adoptTexture(makeTerrainTexture(scenery, biome));
    const shoulderMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        map: shoulderTexture,
        color: frozen
          ? '#f0f8fd'
          : biome === 'SAVANNA'
            ? '#b98b47'
            : biome === 'DESERT'
              ? '#d8b06a'
              : biome === 'COAST'
                ? '#c2a36f'
                : biome === 'PERMANENT'
                  ? '#526944'
                  : config.snow
                    ? '#edf6fb'
                    : '#394331',
        roughness: 0.96,
        metalness: 0.01,
        side: THREE.DoubleSide,
      }),
    );
    this.shoulderMaterial = shoulderMaterial;
    for (const side of [-1, 1] as const) {
      const shoulder = new THREE.Mesh(
        buildTerrainShoulder(path, side, half, this.clearance),
        shoulderMaterial,
      );
      shoulder.name = 'terrain-shoulder';
      shoulder.receiveShadow = false;
      this.terrainShoulders.push(shoulder);
      group.add(shoulder);
    }

    /* Sky + stars -------------------------------------------------- */
    const skyMaterial = this.adoptMaterial(
      new THREE.ShaderMaterial({
        uniforms: {
          topColor: { value: new THREE.Color(config.skyColor) },
          bottomColor: { value: new THREE.Color(config.fogColor) },
          glowColor: { value: new THREE.Color(config.neonColor) },
        },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 topColor;
          uniform vec3 bottomColor;
          uniform vec3 glowColor;
          varying vec3 vDir;
          void main() {
            float h = normalize(vDir).y;
            float t = smoothstep(-0.08, 0.72, h);
            vec3 col = mix(bottomColor, topColor, t);
            float glow = pow(max(0.0, 1.0 - abs(h - 0.015) * 5.5), 4.0);
            col += glowColor * glow * 0.28;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    this.skyMaterial = skyMaterial;
    const sky = new THREE.Mesh(new THREE.SphereGeometry(4200, 32, 20), skyMaterial);
    group.add(sky);

    const starPositions: number[] = [];
    let starSeed = 7731;
    const rand = (): number => {
      starSeed = (starSeed * 1664525 + 1013904223) % 4294967296;
      return starSeed / 4294967296;
    };
    for (let i = 0; i < 1400; i++) {
      const theta = rand() * Math.PI * 2;
      const phi = rand() * 0.46 + 0.02;
      const radius = 3400;
      starPositions.push(
        Math.cos(theta) * Math.sin(phi) * radius,
        Math.cos(phi) * radius * 0.6 + 250,
        Math.sin(theta) * Math.sin(phi) * radius,
      );
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
    const stars = new THREE.Points(
      starGeometry,
      this.adoptMaterial(
        new THREE.PointsMaterial({
          color: '#d9e8ff',
          size: 2.4,
          sizeAttenuation: false,
          transparent: true,
          opacity: 0.7,
          depthWrite: false,
        }),
      ),
    );
    this.stars = stars;
    group.add(stars);

    /* Daytime cloud layer ------------------------------------------ */
    this.buildClouds();

    /* Sunset sun disc ---------------------------------------------- */
    this.buildSunDisc();

    /* Road --------------------------------------------------------- */
    const asphalt = this.adoptTexture(
      makeAsphaltTexture(frozen ? '#c7e2ec' : config.roadColor),
    );
    const daylightAsphalt = this.adoptTexture(makeAsphaltTexture('#59616b'));
    this.baseAsphalt = asphalt;
    this.daylightAsphalt = daylightAsphalt;
    const roadMaterial = frozen
      ? this.adoptMaterial(
          new THREE.MeshPhysicalMaterial({
            map: asphalt,
            color: biome === 'ICE' ? '#ddf8ff' : '#e4f0f6',
            roughness: biome === 'ICE' ? 0.1 : 0.28,
            metalness: biome === 'ICE' ? 0.58 : 0.34,
            clearcoat: 1,
            clearcoatRoughness: biome === 'ICE' ? 0.03 : 0.16,
            envMapIntensity: biome === 'ICE' ? 1.9 : 1.2,
            side: THREE.DoubleSide,
          }),
        )
      : this.adoptMaterial(
          new THREE.MeshStandardMaterial({
            map: asphalt,
            color: '#ffffff',
            roughness: 0.68,
            metalness: 0.28,
            side: THREE.DoubleSide,
          }),
        );
    const road = new THREE.Mesh(buildRibbon(path, -half, half, 0.02, 6), roadMaterial);
    group.add(road);
    this.roadMaterial = roadMaterial;

    // A second, ultra-smooth additive skin catches the PMREM neon environment
    // during rain, producing wet-road reflections without external textures.
    this.wetMaterial = this.adoptMaterial(
      new THREE.MeshPhysicalMaterial({
        color: this.config.neonColor,
        metalness: 0.45,
        roughness: 0.08,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.6,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const wetOverlay = new THREE.Mesh(
      buildRibbon(path, -half + 0.15, half - 0.15, 0.045, 4),
      this.wetMaterial,
    );
    wetOverlay.renderOrder = 1;
    wetOverlay.visible = false;
    this.wetOverlay = wetOverlay;
    group.add(wetOverlay);

    /* Kerbs / run-off --------------------------------------------- */
    const kerbA = frozen ? new THREE.Color('#8cecff') : new THREE.Color().copy(neon);
    const kerbB = frozen ? new THREE.Color('#f8ffff') : new THREE.Color('#0a0a12');
    const kerbMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    );
    const kerbLeft = new THREE.Mesh(
      buildStripeRibbon(path, -half - 1.35, -half, 0.03, 4.5, kerbA, kerbB),
      kerbMaterial,
    );
    const kerbRight = new THREE.Mesh(
      buildStripeRibbon(path, half, half + 1.35, 0.03, 4.5, kerbB, kerbA),
      kerbMaterial,
    );
    this.neonKerbs.push(kerbLeft, kerbRight);
    group.add(kerbLeft, kerbRight);

    // Daylight uses the classic red/white kerb; it is laid over the neon kerb
    // and only enabled in clear-weather mode.
    const daylightKerbMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.72,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
    );
    const daylightRed = new THREE.Color(frozen ? '#91eaff' : '#d72b3f');
    const daylightWhite = new THREE.Color(frozen ? '#ffffff' : '#eef2f4');
    for (const side of [-1, 1] as const) {
      const inner = side < 0 ? -half - 1.35 : half;
      const outer = side < 0 ? -half : half + 1.35;
      const kerb = new THREE.Mesh(
        buildStripeRibbon(path, inner, outer, 0.042, 3.4, daylightRed, daylightWhite),
        daylightKerbMaterial,
      );
      kerb.visible = false;
      kerb.renderOrder = 2;
      this.daylightKerbs.push(kerb);
      group.add(kerb);
    }

    /* Neon edge lines + bloom strips -------------------------------- */
    const lineMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: config.neonColor, toneMapped: false }),
    );
    this.edgeLineMaterial = lineMaterial;
    for (const side of [-1, 1]) {
      const edge = new THREE.Mesh(
        buildRibbon(path, side * (half - 0.55) - 0.09, side * (half - 0.55) + 0.09, 0.045),
        lineMaterial,
      );
      group.add(edge);
    }
    if (this.config.gutter) {
      const gutterMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({
          color: '#3b4b46',
          roughness: 0.34,
          metalness: 0.55,
        }),
      );
      for (const side of [-1, 1]) {
        const gutter = new THREE.Mesh(
          buildRibbon(path, side * (half - 0.72), side * (half - 0.42), 0.028),
          gutterMaterial,
        );
        gutter.renderOrder = 2;
        group.add(gutter);
      }
    }

    const glowMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        color: config.neonColor,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.edgeGlowMaterial = glowMaterial;
    for (const side of [-1, 1]) {
      const glow = new THREE.Mesh(
        buildRibbon(path, side * (half - 0.2) - 1.1, side * (half - 0.2) + 1.1, 0.05),
        glowMaterial,
      );
      group.add(glow);
    }

    const dashMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: DASH, toneMapped: false }),
    );
    group.add(new THREE.Mesh(buildDashedCentreLine(path, 0.12), dashMaterial));

    /* Guard rails -------------------------------------------------- */
    const railWallMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        color: config.neonColor,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.railWallMaterial = railWallMaterial;
    const railTopMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: config.neonColor, toneMapped: false }),
    );
    this.railTopMaterial = railTopMaterial;
    for (const side of [-1, 1]) {
      const offset = side * (half + 1.45);
      const wall = new THREE.Mesh(buildWall(path, offset, 0.08, 1.15), railWallMaterial);
      group.add(wall);
      const top = new THREE.Mesh(
        buildRibbon(path, offset - 0.07, offset + 0.07, 1.23),
        railTopMaterial,
      );
      group.add(top);
    }

    /* Rail posts --------------------------------------------------- */
    const postGeometry = new THREE.BoxGeometry(0.09, 1.25, 0.09);
    const postMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        color: config.neonColor,
        transparent: true,
        opacity: 0.65,
        toneMapped: false,
      }),
    );
    this.railPostMaterial = postMaterial;
    const postSpacing = 10;
    const postCount = Math.floor(path.length / postSpacing) * 2;
    const posts = new THREE.InstancedMesh(postGeometry, postMaterial, postCount);
    const dummy = new THREE.Object3D();
    let postIndex = 0;
    for (let d = 0; d < path.length - 4; d += postSpacing) {
      const frame = path.frameAt(d / path.length);
      for (const side of [-1, 1]) {
        const offset = side * (half + 1.45);
        const p = frame.position.clone().addScaledVector(frame.right, offset);
        dummy.position.set(
          p.x,
          frame.position.y + offset * Math.tan(frame.bank) + 0.66,
          p.z,
        );
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        posts.setMatrixAt(postIndex++, dummy.matrix);
      }
    }
    posts.count = postIndex;
    posts.instanceMatrix.needsUpdate = true;
    group.add(posts);

    /* Support pillars + figure-8 overpass -------------------------- */
    this.computeBridgeRuns();
    this.buildSupportPillars();
    this.buildBridgeStructures();

    /* Start line, gate, boost pads --------------------------------- */
    this.buildStartLine();
    this.buildStartGate();
    this.buildBoostPads();

    /* City / forest / harbour, lights, poles ----------------------- */
    this.buildCity();
    this.buildSceneryDetails();
    this.buildBiomeLandmarks();
    this.buildTunnels();
    this.buildTireBarriers();
    this.buildGrandstands();
    this.buildChevronSigns();
    this.buildAdGantries();
    this.buildBrakeBoards();
    if (config.causeway) this.buildCauseway();
    this.buildTrackLights();
    this.clampTerrainAgainstRoads();
    this.finalizeRenderBounds();
  }

  /** Second, float-safe clamp pass over every shoulder vertex. */
  private clampTerrainAgainstRoads(): void {
    const half = this.path.halfWidth;
    for (const shoulder of this.terrainShoulders) {
      const attribute = shoulder.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < attribute.count; i++) {
        const floor = this.clearance.lowestRoadY(
          attribute.getX(i),
          attribute.getZ(i),
          half + 6.0,
        );
        if (floor === null) continue;
        attribute.setY(i, Math.min(attribute.getY(i), floor - 0.7));
      }
      attribute.needsUpdate = true;
      shoulder.geometry.computeBoundingBox();
      shoulder.geometry.computeBoundingSphere();
    }
  }

  /**
   * Rebuild all procedural geometry and instance bounds once every mesh has
   * its final vertex positions/instance matrices. Without this, Three.js can
   * cull long ribbons, hills or instanced props prematurely at screen edges.
   */
  private finalizeRenderBounds(): void {
    this.group.traverse((object) => {
      if (
        object instanceof THREE.Mesh ||
        object instanceof THREE.Points ||
        object instanceof THREE.Line
      ) {
        if (object.geometry) {
          object.geometry.computeBoundingBox();
          object.geometry.computeBoundingSphere();
        }
      }
      if (object instanceof THREE.InstancedMesh) {
        object.computeBoundingBox();
        object.computeBoundingSphere();
      }
    });
    for (const shoulder of this.terrainShoulders) {
      // These two ribbons wrap the entire circuit; culling them has no benefit.
      shoulder.frustumCulled = false;
    }
  }

  /**
   * Find elevated stretches of road that pass directly above another part of
   * the circuit. Those stretches become proper bridge decks with fascia and
   * under-deck cross beams; all other elevated road stays as a hillside.
   */
  private computeBridgeRuns(): void {
    const { frames, count } = this.path;
    const half = this.path.halfWidth;
    const elevated = frames.map((frame) => frame.position.y > 2.5);
    if (!elevated.some(Boolean)) return;

    const overlap: number[] = [];
    for (let i = 0; i < count; i += 4) {
      if (!elevated[i]) continue;
      const frame = frames[i]!;
      for (let j = 0; j < count; j += 6) {
        if (Math.abs(i - j) < 100) continue;
        const other = frames[j]!;
        if (frame.position.y - other.position.y < 4) continue;
        const dx = frame.position.x - other.position.x;
        const dz = frame.position.z - other.position.z;
        if (dx * dx + dz * dz < (half + 6) ** 2) {
          overlap.push(i);
          break;
        }
      }
    }
    if (overlap.length === 0) return;

    const visited = new Array<boolean>(count).fill(false);
    for (const marked of overlap) {
      if (visited[marked]) continue;
      let start = marked;
      let guard = 0;
      while (elevated[(start - 1 + count) % count] && guard++ < count) {
        start = (start - 1 + count) % count;
      }
      let length = 0;
      while (elevated[(start + length) % count] && length < count) {
        visited[(start + length) % count] = true;
        length++;
      }
      if (length >= 8) this.bridgeRuns.push({ start, count: length });
    }
  }

  private buildSunDisc(): void {
    const texture = this.adoptTexture(makeSunTexture());
    const material = this.adoptMaterial(
      new THREE.SpriteMaterial({
        map: texture,
        color: '#ffffff',
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false,
      }),
    );
    const sun = new THREE.Sprite(material);
    const frame = this.path.frameAt(0);
    const position = frame.position.clone().addScaledVector(frame.flatTangent, 2400);
    position.y += 360;
    sun.position.copy(position);
    sun.scale.set(520, 520, 1);
    sun.visible = false;
    this.sunAnchor.copy(position);
    this.sunDisc = sun;
    this.group.add(sun);

    const dayTexture = this.adoptTexture(makeDaySunTexture());
    const dayMaterial = this.adoptMaterial(
      new THREE.SpriteMaterial({
        map: dayTexture,
        color: '#ffffff',
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false,
      }),
    );
    const daySun = new THREE.Sprite(dayMaterial);
    daySun.position.copy(position);
    daySun.position.addScaledVector(frame.right, -950);
    daySun.position.y = position.y + 500;
    daySun.scale.set(380, 380, 1);
    daySun.visible = false;
    this.daySunAnchor.copy(daySun.position);
    this.daySunDisc = daySun;
    this.group.add(daySun);
  }

  private buildClouds(): void {
    const texture = this.adoptTexture(makeCloudTexture());
    const material = this.adoptMaterial(
      new THREE.SpriteMaterial({
        map: texture,
        color: '#ffffff',
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        depthTest: true,
        fog: false,
      }),
    );
    const clouds = new THREE.Group();
    const center = this.path.frames[0]!.position;
    let seed = 93017;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 22; i++) {
      const angle = (i / 22) * Math.PI * 2 + rand() * 0.22;
      const radius = 1500 + rand() * 1500;
      const cloud = new THREE.Sprite(material);
      cloud.position.set(
        center.x + Math.cos(angle) * radius,
        620 + rand() * 820,
        center.z + Math.sin(angle) * radius,
      );
      const size = 420 + rand() * 620;
      cloud.scale.set(size, size * (0.28 + rand() * 0.12), 1);
      cloud.material.rotation = 0;
      clouds.add(cloud);
    }
    clouds.visible = false;
    this.clouds = clouds;
    this.group.add(clouds);
  }

  private buildSupportPillars(): void {
    const { path } = this;
    const spacing = 22;
    const count = Math.floor(path.length / spacing);
    const pillarGeometry = new THREE.BoxGeometry(1, 1, 1);
    const pillarMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#080b14', roughness: 0.6, metalness: 0.6 }),
    );
    const stripMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.config.neonColor, toneMapped: false }),
    );
    const pillars = new THREE.InstancedMesh(pillarGeometry, pillarMaterial, count);
    const strips = new THREE.InstancedMesh(pillarGeometry, stripMaterial, count);
    pillars.name = 'support-pillars';
    strips.name = 'support-strips';
    const dummy = new THREE.Object3D();
    let placed = 0;

    for (let i = 0; i < count; i++) {
      const progress = (i * spacing + 8) / path.length;
      const frame = path.frameAt(progress);
      const half = path.halfWidth;
      const lower = this.clearance.nearestLowerRoad(
        frame.position.x,
        frame.position.z,
        half + 3.0,
        frame.position.y,
      );
      if (lower) {
        if (frame.position.y - lower.roadY >= 3.0) {
          this.buildPortalFrame(frame.position.y, lower, pillarMaterial);
        }
        continue;
      }

      const height = frame.position.y - GROUND_Y;
      dummy.position.set(frame.position.x, GROUND_Y + height / 2, frame.position.z);
      dummy.rotation.set(0, Math.atan2(frame.flatTangent.x, frame.flatTangent.z), 0);
      dummy.scale.set(2.4, height, 2.4);
      dummy.updateMatrix();
      pillars.setMatrixAt(placed, dummy.matrix);

      const strip = frame.position.clone().addScaledVector(frame.right, 1.2);
      dummy.position.set(strip.x, GROUND_Y + height / 2, strip.z);
      dummy.scale.set(0.1, height, 0.1);
      dummy.updateMatrix();
      strips.setMatrixAt(placed, dummy.matrix);
      placed++;
    }
    pillars.count = placed;
    strips.count = placed;
    pillars.instanceMatrix.needsUpdate = true;
    strips.instanceMatrix.needsUpdate = true;
    this.group.add(pillars, strips);
  }

  /**
   * Replace a vertical column that would land on a lower carriageway with a
   * portal frame: both legs stand outside the lower road and a crossbeam picks
   * up the elevated deck above it.
   */
  private buildPortalFrame(
    upperY: number,
    lower: TrackClearanceHit,
    material: THREE.Material,
  ): void {
    const beamTopY = upperY - 0.55;
    const beamHeight = 0.8;
    const beamBottomY = beamTopY - beamHeight;
    let offset = this.path.halfWidth + 4.5;
    let safe = false;
    let leftX = 0;
    let leftZ = 0;
    let rightX = 0;
    let rightZ = 0;
    while (offset <= this.path.halfWidth + 15) {
      leftX = lower.center.x - lower.right.x * offset;
      leftZ = lower.center.z - lower.right.z * offset;
      rightX = lower.center.x + lower.right.x * offset;
      rightZ = lower.center.z + lower.right.z * offset;
      safe =
        this.clearance.isClearBelow(leftX, leftZ, 3.0, beamBottomY) &&
        this.clearance.isClearBelow(rightX, rightZ, 3.0, beamBottomY);
      if (safe) break;
      offset += 2;
    }
    if (!safe) return;

    const group = new THREE.Group();
    group.position.copy(lower.center);
    const basis = new THREE.Matrix4().makeBasis(lower.right, UP, lower.tangent);
    group.quaternion.setFromRotationMatrix(basis);

    const columnHeight = Math.max(2, beamBottomY - GROUND_Y);
    const columnY = (GROUND_Y + beamBottomY) / 2 - lower.center.y;
    for (const side of [-1, 1] as const) {
      const column = new THREE.Mesh(new THREE.BoxGeometry(1.5, columnHeight, 1.5), material);
      column.position.set(side * offset, columnY, 0);
      column.name = 'portal-column';
      group.add(column);
    }
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(offset * 2 + 1.5, beamHeight, 1.7),
      material,
    );
    beam.name = 'portal-beam';
    beam.position.set(0, beamTopY - beamHeight / 2 - lower.center.y, 0);
    group.add(beam);
    group.name = 'portal-frame';
    group.userData.beamBottomY = beamBottomY;
    this.group.add(group);
  }

  private buildBridgeStructures(): void {
    if (this.bridgeRuns.length === 0) return;
    const { frames, count, halfWidth: half } = this.path;
    const undersideMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#070a12',
        roughness: 0.55,
        metalness: 0.7,
        side: THREE.DoubleSide,
      }),
    );
    const fasciaMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#0b101b',
        emissive: new THREE.Color(this.config.neonColor),
        emissiveIntensity: 0.16,
        roughness: 0.42,
        metalness: 0.8,
      }),
    );
    const beamMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#111722', roughness: 0.5, metalness: 0.75 }),
    );
    const columnMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#090d16', roughness: 0.6, metalness: 0.65 }),
    );
    const up = new THREE.Vector3(0, 1, 0);

    for (const run of this.bridgeRuns) {
      const sample = (k: number): TrackFrame => frames[(run.start + k) % count]!;

      // Under-deck surface.
      const positions: number[] = [];
      const indices: number[] = [];
      for (let k = 0; k <= run.count; k++) {
        const frame = sample(k);
        const inner = -half + 0.2;
        const outer = half - 0.2;
        const a = frame.position.clone().addScaledVector(frame.right, inner);
        const b = frame.position.clone().addScaledVector(frame.right, outer);
        a.y = this.path.surfaceHeight(frame, inner) - 0.42;
        b.y = this.path.surfaceHeight(frame, outer) - 0.42;
        positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
        if (k < run.count) {
          const base = k * 2;
          indices.push(base, base + 3, base + 1, base, base + 2, base + 3);
        }
      }
      const underGeometry = new THREE.BufferGeometry();
      underGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      underGeometry.setIndex(indices);
      underGeometry.computeVertexNormals();
      this.group.add(new THREE.Mesh(underGeometry, undersideMaterial));

      // Deep side fascias + neon lip.
      for (const side of [-1, 1]) {
        const fasciaPositions: number[] = [];
        const fasciaIndices: number[] = [];
        const lipPositions: number[] = [];
        const lipIndices: number[] = [];
        for (let k = 0; k <= run.count; k++) {
          const frame = sample(k);
          const offset = side * (half + 0.28);
          const p = frame.position.clone().addScaledVector(frame.right, offset);
          const surface = this.path.surfaceHeight(frame, offset);
          fasciaPositions.push(p.x, surface - 0.46, p.z, p.x, surface + 0.1, p.z);
          lipPositions.push(p.x, surface + 0.1, p.z, p.x, surface + 0.18, p.z);
          if (k < run.count) {
            const base = k * 2;
            fasciaIndices.push(base, base + 3, base + 1, base, base + 2, base + 3);
            lipIndices.push(base, base + 3, base + 1, base, base + 2, base + 3);
          }
        }
        const fasciaGeometry = new THREE.BufferGeometry();
        fasciaGeometry.setAttribute('position', new THREE.Float32BufferAttribute(fasciaPositions, 3));
        fasciaGeometry.setIndex(fasciaIndices);
        fasciaGeometry.computeVertexNormals();
        this.group.add(new THREE.Mesh(fasciaGeometry, fasciaMaterial));

        const lipGeometry = new THREE.BufferGeometry();
        lipGeometry.setAttribute('position', new THREE.Float32BufferAttribute(lipPositions, 3));
        lipGeometry.setIndex(lipIndices);
        lipGeometry.computeVertexNormals();
        this.group.add(
          new THREE.Mesh(
            lipGeometry,
            this.adoptMaterial(
              new THREE.MeshBasicMaterial({ color: this.config.neonColor, toneMapped: false }),
            ),
          ),
        );
      }

      // Under-deck cross beams.
      const beamCount = Math.max(1, Math.floor(run.count / 7));
      const beams = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        beamMaterial,
        beamCount,
      );
      const dummy = new THREE.Object3D();
      const basis = new THREE.Matrix4();
      for (let b = 0; b < beamCount; b++) {
        const frame = sample(Math.min(run.count - 1, b * 7 + 3));
        basis.makeBasis(frame.right, up, frame.flatTangent);
        dummy.position.copy(frame.position);
        dummy.position.y -= 0.58;
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(half * 2 + 3.2, 0.28, 0.52);
        dummy.updateMatrix();
        beams.setMatrixAt(b, dummy.matrix);
      }
      beams.instanceMatrix.needsUpdate = true;
      this.group.add(beams);

      // Slender side piers keep the deck visually grounded without piercing
      // the lower carriageway at the crossover.
      const pierIndices: number[] = [];
      for (let k = 8; k < run.count - 4; k += 10) {
        const index = (run.start + k) % count;
        const frame = frames[index]!;
        const left = frame.position.clone().addScaledVector(frame.right, -(half + 1.8));
        const right = frame.position.clone().addScaledVector(frame.right, half + 1.8);
        if (
          !this.clearance.isClearBelow(left.x, left.z, 3.0, frame.position.y - 0.5) ||
          !this.clearance.isClearBelow(right.x, right.z, 3.0, frame.position.y - 0.5)
        ) {
          continue;
        }
        pierIndices.push(index);
      }
      if (pierIndices.length > 0) {
        const piers = new THREE.InstancedMesh(
          new THREE.BoxGeometry(1, 1, 1),
          columnMaterial,
          pierIndices.length * 2,
        );
        piers.name = 'bridge-side-piers';
        let placed = 0;
        for (const index of pierIndices) {
          const frame = frames[index]!;
          for (const side of [-1, 1]) {
            const offset = side * (half + 1.8);
            const p = frame.position.clone().addScaledVector(frame.right, offset);
            const top = this.path.surfaceHeight(frame, offset) - 0.5;
            const height = Math.max(1, top - GROUND_Y);
            dummy.position.set(p.x, GROUND_Y + height / 2, p.z);
            dummy.rotation.set(0, Math.atan2(frame.flatTangent.x, frame.flatTangent.z), 0);
            dummy.scale.set(0.42, height, 0.42);
            dummy.updateMatrix();
            piers.setMatrixAt(placed++, dummy.matrix);
          }
        }
        piers.count = placed;
        piers.instanceMatrix.needsUpdate = true;
        this.group.add(piers);
      }
    }
  }

  private buildStartLine(): void {
    const frame = this.path.frameAt(0);
    const half = this.path.halfWidth;
    const center = frame.position.clone();
    center.y += 0.055;
    const forward = frame.flatTangent;
    const right = frame.right;
    const length = 3;
    const corners = [
      center.clone().addScaledVector(forward, -length / 2).addScaledVector(right, -half),
      center.clone().addScaledVector(forward, -length / 2).addScaledVector(right, half),
      center.clone().addScaledVector(forward, length / 2).addScaledVector(right, half),
      center.clone().addScaledVector(forward, length / 2).addScaledVector(right, -half),
    ];
    const positions: number[] = [];
    const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
    for (const c of corners) positions.push(c.x, c.y, c.z);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex([0, 2, 1, 0, 3, 2]);
    geometry.computeVertexNormals();

    geometry.computeBoundingBox();

    geometry.computeBoundingSphere();

    const texture = this.adoptTexture(makeCheckerTexture());
    const material = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        map: texture,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    const line = new THREE.Mesh(geometry, material);
    line.renderOrder = 2;
    this.group.add(line);
  }

  private buildStartGate(): void {
    const frame = this.path.frameAt(0);
    const half = this.path.halfWidth;
    const gate = new THREE.Group();
    gate.position.copy(frame.position);
    const basis = new THREE.Matrix4().makeBasis(frame.right, UP, frame.flatTangent);
    gate.quaternion.setFromRotationMatrix(basis);

    const dark = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#0b0e18', roughness: 0.45, metalness: 0.8 }),
    );
    const neon = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.config.neonColor, toneMapped: false }),
    );
    const accent = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.accentColor.getStyle(), toneMapped: false }),
    );

    const pillarWidth = 0.75;
    for (const side of [-1, 1]) {
      const x = side * (half + 2.4);
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(pillarWidth, 8.4, pillarWidth), dark);
      pillar.position.set(x, 4.2, 0);
      gate.add(pillar);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 8.2, 0.12), neon);
      strip.position.set(x - side * 0.42, 4.2, 0);
      gate.add(strip);
      const strip2 = strip.clone();
      strip2.material = accent;
      strip2.position.z = 0.42;
      gate.add(strip2);
    }

    const beam = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 5.6, 0.65, 0.9), dark);
    beam.position.set(0, 8.1, 0);
    gate.add(beam);
    const beamNeon = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 5.6, 0.08, 0.12), neon);
    beamNeon.position.set(0, 7.76, 0.46);
    gate.add(beamNeon);

    const signTexture = this.adoptTexture(
      makeSignTexture('NEON VELOCITY', this.config.name, this.config.neonColor),
    );
    const signMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        map: signTexture,
        toneMapped: false,
        transparent: true,
        // Single-sided faces are duplicated back-to-back so the text reads
        // normally from both the start grid and the finish-line approach.
        side: THREE.FrontSide,
      }),
    );
    const signGeometry = new THREE.PlaneGeometry(half * 1.5, half * 0.28);
    const signFront = new THREE.Mesh(signGeometry, signMaterial);
    signFront.position.set(0, 6.9, 0.49);
    gate.add(signFront);
    const signBack = new THREE.Mesh(signGeometry, signMaterial);
    signBack.position.set(0, 6.9, -0.49);
    signBack.rotation.y = Math.PI;
    gate.add(signBack);

    this.group.add(gate);
  }

  private buildBoostPads(): void {
    const texture = this.adoptTexture(makeBoostTexture());
    const width = Math.min(this.config.roadWidth * 0.62, 13);
    for (const progress of this.config.boostPadProgress) {
      const frame = this.path.frameAt(progress);
      const material = this.adoptMaterial(
        new THREE.MeshBasicMaterial({
          map: texture,
          color: this.config.neonColor,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      const geometry = new THREE.PlaneGeometry(width, 7);
      geometry.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(frame.position);
      mesh.position.y += 0.09;
      const basis = new THREE.Matrix4().makeBasis(frame.right, UP, frame.flatTangent);
      mesh.quaternion.setFromRotationMatrix(basis);
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.boostPads.push({
        progress,
        position: frame.position.clone(),
        right: frame.right.clone(),
        tangent: frame.flatTangent.clone(),
        mesh,
      });
    }
  }

  private buildTunnels(): void {
    const ranges = this.config.tunnelRanges;
    if (!ranges || ranges.length === 0) return;
    const { frames, count } = this.path;
    const half = this.path.halfWidth;
    // The rail sits at half + 1.45. Keep the wall another 2 m outboard so a
    // drifting car, mirror or rear wing can never visually pierce the shell.
    const wallOffset = half + 3.45;
    const frozenTunnel = this.biome === 'SNOW' || this.biome === 'ICE';
    const wallMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: frozenTunnel ? '#8ed8ea' : '#080a10',
        emissive: frozenTunnel ? '#1c6f89' : '#000000',
        emissiveIntensity: frozenTunnel ? 0.28 : 0,
        roughness: frozenTunnel ? 0.26 : 0.78,
        metalness: frozenTunnel ? 0.42 : 0.35,
        side: THREE.DoubleSide,
      }),
    );
    const ceilingMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: frozenTunnel ? '#a9e9f7' : '#06080d',
        emissive: frozenTunnel ? '#1f718c' : '#000000',
        emissiveIntensity: frozenTunnel ? 0.22 : 0,
        roughness: frozenTunnel ? 0.3 : 0.85,
        metalness: frozenTunnel ? 0.34 : 0.25,
        side: THREE.DoubleSide,
      }),
    );
    const neonMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.config.neonColor, toneMapped: false }),
    );
    const lightMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: '#e8f9ff', toneMapped: false }),
    );

    for (const [startProgress, endProgress] of ranges) {
      const start = Math.floor(startProgress * count);
      const end = Math.floor(endProgress * count);
      if (end - start < 15) continue;
      this.tunnelVolumes.push({
        start: startProgress,
        end: endProgress,
        wallOffset,
        roofHeight: 5.1,
        arch: false,
      });
      const sample = (k: number): TrackFrame => frames[(start + k) % count]!;

      const wallPositions: number[] = [];
      const wallIndices: number[] = [];
      const ceilingPositions: number[] = [];
      const ceilingIndices: number[] = [];
      const stripPositions: number[] = [];
      const stripIndices: number[] = [];
      for (let k = 0; k <= end - start; k++) {
        const frame = sample(k);
        const right = frame.right;
        const wallBottom = frame.position.y + 0.05;
        const wallTop = frame.position.y + 5.0;
        for (const side of [-1, 1]) {
          const p = frame.position.clone().addScaledVector(right, side * wallOffset);
          wallPositions.push(p.x, wallBottom, p.z, p.x, wallTop, p.z);
          stripPositions.push(
            p.x - right.x * 0.02,
            frame.position.y + 2.4,
            p.z - right.z * 0.02,
            p.x - right.x * 0.02,
            frame.position.y + 2.52,
            p.z - right.z * 0.02,
          );
        }

        const left = frame.position.clone().addScaledVector(right, -wallOffset);
        const rightEdge = frame.position.clone().addScaledVector(right, wallOffset);
        left.y = frame.position.y + 5.0;
        rightEdge.y = frame.position.y + 5.0;
        const ceilingBase = ceilingPositions.length / 3;
        ceilingPositions.push(left.x, left.y, left.z, rightEdge.x, rightEdge.y, rightEdge.z);
        if (k < end - start) {
          ceilingIndices.push(
            ceilingBase,
            ceilingBase + 3,
            ceilingBase + 1,
            ceilingBase,
            ceilingBase + 2,
            ceilingBase + 3,
          );
        }
      }

      // Four vertices per cross-section (left bottom/top, right bottom/top).
      // Connect each wall independently; otherwise the quads bridge across the
      // carriageway and turn the tunnel into a solid occluder.
      const span = end - start;
      for (let k = 0; k < span; k++) {
        const b = k * 4;
        wallIndices.push(b, b + 5, b + 1, b, b + 4, b + 5);
        wallIndices.push(b + 2, b + 7, b + 3, b + 2, b + 6, b + 7);
        stripIndices.push(b, b + 5, b + 1, b, b + 4, b + 5);
        stripIndices.push(b + 2, b + 7, b + 3, b + 2, b + 6, b + 7);
      }

      const wallGeometry = new THREE.BufferGeometry();
      wallGeometry.setAttribute('position', new THREE.Float32BufferAttribute(wallPositions, 3));
      wallGeometry.setIndex(wallIndices);
      wallGeometry.computeVertexNormals();
      this.group.add(new THREE.Mesh(wallGeometry, wallMaterial));

      const ceilingGeometry = new THREE.BufferGeometry();
      ceilingGeometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(ceilingPositions, 3),
      );
      ceilingGeometry.setIndex(ceilingIndices);
      ceilingGeometry.computeVertexNormals();
      this.group.add(new THREE.Mesh(ceilingGeometry, ceilingMaterial));

      const stripGeometry = new THREE.BufferGeometry();
      stripGeometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(stripPositions, 3),
      );
      stripGeometry.setIndex(stripIndices);
      stripGeometry.computeVertexNormals();
      this.group.add(new THREE.Mesh(stripGeometry, neonMaterial));

      const lightCount = Math.max(1, Math.floor((end - start) / 12));
      const lights = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        lightMaterial,
        lightCount * 2,
      );
      const dummy = new THREE.Object3D();
      let placed = 0;
      for (let i = 0; i < lightCount; i++) {
        const frame = sample(Math.min(end - start, i * 12 + 4));
        for (const side of [-1, 1]) {
          const p = frame.position.clone().addScaledVector(frame.right, side * (half - 2.2));
          dummy.position.set(p.x, frame.position.y + 4.82, p.z);
          dummy.rotation.set(0, Math.atan2(frame.flatTangent.x, frame.flatTangent.z), 0);
          dummy.scale.set(1.6, 0.06, 0.32);
          dummy.updateMatrix();
          lights.setMatrixAt(placed++, dummy.matrix);
        }
      }
      lights.count = placed;
      lights.instanceMatrix.needsUpdate = true;
      this.group.add(lights);
    }
  }

  /** Forest / mountain / harbour dressing around the circuit. */
  private buildSceneryDetails(): void {
    const scenery = this.config.scenery ?? 'city';
    const biome = this.biome;
    const sakuraTrack = this.config.id === 'suzuka-figure-8';
    const { frames, count } = this.path;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const coarse: THREE.Vector3[] = [];
    for (let i = 0; i < count; i += 8) {
      const p = frames[i]!.position;
      coarse.push(p);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    minX -= 430;
    maxX += 430;
    minZ -= 430;
    maxZ += 430;

    let seed = 43891;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const distToTrack = (x: number, z: number): number => {
      let nearest = Infinity;
      for (const p of coarse) {
        const dx = x - p.x;
        const dz = z - p.z;
        nearest = Math.min(nearest, dx * dx + dz * dz);
      }
      return Math.sqrt(nearest);
    };

    // Low-poly terrain relief. This keeps the horizon alive and gives the
    // driver distant silhouettes instead of a flat void.
    const hillColor =
      biome === 'ICE'
        ? '#dcefff'
        : biome === 'SNOW'
          ? '#d8e6ee'
          : biome === 'SAVANNA'
            ? '#9d6a35'
            : biome === 'DESERT'
              ? '#c09353'
              : biome === 'PERMANENT'
                ? '#425638'
                : biome === 'COAST'
                  ? '#5d704c'
                  : '#3c4a39';
    const hillMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: hillColor,
        roughness: 0.97,
        metalness: 0.02,
        flatShading: true,
      }),
    );
    this.hillMaterial = hillMaterial;
    const hillCount =
      biome === 'ICE'
        ? 18
        : biome === 'SNOW'
          ? 28
          : biome === 'SAVANNA'
            ? 24
            : biome === 'DESERT'
              ? 20
              : biome === 'PERMANENT'
                ? 38
                : scenery === 'mountain'
                  ? 58
                  : 42;
    const hills = new THREE.InstancedMesh(
      new THREE.DodecahedronGeometry(1, 0),
      hillMaterial,
      hillCount,
    );
    const hillDummy = new THREE.Object3D();
    hills.name = 'terrain-hills';
    let hillIndex = 0;
    for (let attempt = 0; attempt < hillCount * 12 && hillIndex < hillCount; attempt++) {
      const x = THREE.MathUtils.lerp(minX - 260, maxX + 260, rand());
      const z = THREE.MathUtils.lerp(minZ - 260, maxZ + 260, rand());
      const width = 24 + rand() * 80;
      const depthScale = width * (0.62 + rand() * 0.55);
      // DodecahedronGeometry has radius 1, so the larger horizontal scale is
      // the real mountain radius. The whole skirt must clear the guardrail.
      const mountainRadius = Math.max(width, depthScale);
      if (!this.isSafePropLocation(x, z, mountainRadius + 8.0)) continue;
      if (
        scenery === 'harbor' &&
        x - mountainRadius < this.harborShoreX + 4
      ) {
        continue;
      }
      const height = 5 + rand() * 24;
      const baseY = scenery === 'harbor' ? this.harborLandTopY : GROUND_Y;
      // Sink every mountain 2 m so its lowest facets never hover over terrain.
      hillDummy.position.set(x, baseY + height * 0.27 - 2, z);
      hillDummy.rotation.set(0, rand() * Math.PI, rand() * 0.12 - 0.06);
      hillDummy.scale.set(width, height, depthScale);
      hillDummy.updateMatrix();
      hills.setMatrixAt(hillIndex++, hillDummy.matrix);
    }
    hills.count = hillIndex;
    hills.instanceMatrix.needsUpdate = true;
    this.group.add(hills);

    const sakura = sakuraTrack;
    const conifer =
      biome === 'SNOW' ||
      biome === 'FOREST' ||
      biome === 'MOUNTAIN' ||
      (biome === 'PERMANENT' && !sakura) ||
      (biome === 'CITY' && !sakura);
    if (conifer) {
      const maxTrees =
        biome === 'SNOW'
          ? 640
          : biome === 'PERMANENT'
            ? scenery === 'forest'
              ? 760
              : 360
            : scenery === 'forest'
              ? 1050
              : scenery === 'mountain'
                ? 420
                : 200;
      const trunkMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({ color: '#34291d', roughness: 0.92 }),
      );
      const foliageMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82, metalness: 0.02 }),
      );
      const trunks = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.23, 0.5, 1, 6),
        trunkMaterial,
        maxTrees,
      );
      const lower = new THREE.InstancedMesh(
        new THREE.ConeGeometry(1, 1, 7),
        foliageMaterial,
        maxTrees,
      );
      const upper = new THREE.InstancedMesh(
        new THREE.ConeGeometry(1, 1, 7),
        foliageMaterial,
        maxTrees,
      );
      const dummy = new THREE.Object3D();
      const foliageColor = new THREE.Color();
      let placed = 0;
      const placeTree = (x: number, z: number, baseY: number): void => {
        if (placed >= maxTrees) return;
        const height = 7 + rand() * 15;
        const radius = 1.9 + rand() * 1.8;
        dummy.position.set(x, baseY + height * 0.2, z);
        dummy.rotation.set(0, rand() * Math.PI, 0);
        dummy.scale.set(1, height * 0.44, 1);
        dummy.updateMatrix();
        trunks.setMatrixAt(placed, dummy.matrix);

        dummy.position.set(x, baseY + height * 0.46, z);
        dummy.scale.set(radius, height * 0.5, radius);
        dummy.updateMatrix();
        lower.setMatrixAt(placed, dummy.matrix);

        dummy.position.set(x, baseY + height * 0.78, z);
        dummy.scale.set(radius * 0.64, height * 0.38, radius * 0.64);
        dummy.updateMatrix();
        upper.setMatrixAt(placed, dummy.matrix);

        if (biome === 'SNOW') {
          foliageColor.setHSL(
            0.53 + rand() * 0.035,
            0.22 + rand() * 0.14,
            0.64 + rand() * 0.2,
          );
        } else {
          foliageColor.setHSL(
            0.275 + rand() * 0.045,
            0.48 + rand() * 0.18,
            0.24 + rand() * 0.13,
          );
        }
        lower.setColorAt(placed, foliageColor);
        upper.setColorAt(placed, foliageColor);
        placed++;
      };

      // Dense roadside avenue first, then fill the wider landscape.
      const roadsideTrees = Math.floor(maxTrees * 0.44);
      for (let i = 0; i < roadsideTrees; i++) {
        const frame = this.path.frameAt((i * 41 + 18) / this.path.length);
        const side = i % 2 === 0 ? 1 : -1;
        const lateral = side * (this.path.halfWidth + 25 + rand() * 18);
        const x = frame.position.x + frame.right.x * lateral;
        const z = frame.position.z + frame.right.z * lateral;
        if (!this.isSafePropLocation(x, z, 4.5)) continue;
        const baseY = this.roadsideY(frame, lateral);
        placeTree(x, z, baseY);
      }
      for (let attempt = 0; attempt < maxTrees * 8 && placed < maxTrees; attempt++) {
        const x = THREE.MathUtils.lerp(minX, maxX, rand());
        const z = THREE.MathUtils.lerp(minZ, maxZ, rand());
        if (!this.isSafePropLocation(x, z, 4.5)) continue;
        placeTree(x, z, GROUND_Y);
      }
      trunks.name = 'conifer-trunks';
      lower.name = 'conifer-lower';
      upper.name = 'conifer-upper';
      trunks.count = placed;
      lower.count = placed;
      upper.count = placed;
      trunks.instanceMatrix.needsUpdate = true;
      lower.instanceMatrix.needsUpdate = true;
      upper.instanceMatrix.needsUpdate = true;
      if (lower.instanceColor) lower.instanceColor.needsUpdate = true;
      if (upper.instanceColor) upper.instanceColor.needsUpdate = true;
      this.group.add(trunks, lower, upper);
    }

    if (sakura) {
      const maxTrees = 360;
      const sakuraClearance = 12.0;
      const trunkMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({ color: '#2e1b28', roughness: 0.94, metalness: 0.02 }),
      );
      const branchMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({ color: '#3a2432', roughness: 0.92, metalness: 0.02 }),
      );
      const blossomMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.78,
          metalness: 0.01,
          flatShading: true,
        }),
      );
      const trunks = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.16, 0.4, 1, 7),
        trunkMaterial,
        maxTrees,
      );
      const branches = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.055, 0.145, 1, 6),
        branchMaterial,
        maxTrees * 4,
      );
      const canopies = new THREE.InstancedMesh(
        new THREE.IcosahedronGeometry(1, 1),
        blossomMaterial,
        maxTrees * 12,
      );
      const trunkDummy = new THREE.Object3D();
      const branchDummy = new THREE.Object3D();
      const canopyDummy = new THREE.Object3D();
      const up = new THREE.Vector3(0, 1, 0);
      const branchTips: THREE.Vector3[] = [];
      const deepPink = new THREE.Color('#f43f5e');
      const warmPink = new THREE.Color('#ff758f');
      const softPink = new THREE.Color('#ffb7c5');
      const palePink = new THREE.Color('#ffe4ec');
      const blossomColor = new THREE.Color();
      let placed = 0;
      let branchIndex = 0;
      let canopyIndex = 0;

      const placeSakura = (x: number, z: number, baseY: number): void => {
        if (placed >= maxTrees) return;
        const trunkHeight = 4.0 + rand() * 1.5;
        trunkDummy.position.set(x, baseY + trunkHeight / 2, z);
        trunkDummy.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI, (rand() - 0.5) * 0.08);
        trunkDummy.scale.set(1, trunkHeight, 1);
        trunkDummy.updateMatrix();
        trunks.setMatrixAt(placed, trunkDummy.matrix);

        branchTips.length = 0;
        const branchCount = 3 + Math.floor(rand() * 2);
        for (let branch = 0; branch < branchCount; branch++) {
          const angle =
            (branch / branchCount) * Math.PI * 2 + (rand() - 0.5) * 0.85;
          const direction = new THREE.Vector3(
            Math.cos(angle),
            0.65 + rand() * 0.55,
            Math.sin(angle),
          ).normalize();
          const start = new THREE.Vector3(
            x,
            baseY + trunkHeight * (0.44 + rand() * 0.2),
            z,
          );
          const length = 2.5 + rand() * 1.8;
          const tip = start.clone().addScaledVector(direction, length);
          branchDummy.position.copy(start).add(tip).multiplyScalar(0.5);
          branchDummy.quaternion.setFromUnitVectors(up, direction);
          branchDummy.scale.set(0.9 + rand() * 0.3, length, 0.9 + rand() * 0.3);
          branchDummy.updateMatrix();
          branches.setMatrixAt(branchIndex++, branchDummy.matrix);
          branchTips.push(tip);
        }

        const topCenter = new THREE.Vector3(x, baseY + trunkHeight + 0.65, z);
        const clusterCount = 8 + Math.floor(rand() * 5);
        for (let cluster = 0; cluster < clusterCount; cluster++) {
          let source: THREE.Vector3;
          if (cluster < branchTips.length) {
            source = branchTips[cluster]!;
          } else if (cluster < branchTips.length + 2) {
            source = topCenter;
          } else {
            source = branchTips[Math.floor(rand() * branchTips.length)]!;
          }
          const size =
            (cluster < branchTips.length ? 1.35 : 1.1) + rand() * 1.15;
          const position = source.clone().add(
            new THREE.Vector3(
              (rand() - 0.5) * 1.7,
              0.2 + rand() * 1.25,
              (rand() - 0.5) * 1.7,
            ),
          );
          canopyDummy.position.copy(position);
          canopyDummy.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
          canopyDummy.scale.set(
            size * (0.95 + rand() * 0.2),
            size * (0.5 + rand() * 0.09),
            size * (0.95 + rand() * 0.2),
          );
          canopyDummy.updateMatrix();
          canopies.setMatrixAt(canopyIndex, canopyDummy.matrix);

          const radial = Math.hypot(position.x - x, position.z - z);
          const vertical = (position.y - baseY) / (trunkHeight + 3.5);
          const light = THREE.MathUtils.clamp(
            (radial / 5.5) * 0.68 + vertical * 0.48 + (rand() - 0.5) * 0.12,
            0,
            1,
          );
          if (light < 0.34) {
            blossomColor.copy(deepPink).lerp(warmPink, light / 0.34);
          } else if (light < 0.67) {
            blossomColor.copy(warmPink).lerp(softPink, (light - 0.34) / 0.33);
          } else {
            blossomColor.copy(softPink).lerp(palePink, (light - 0.67) / 0.33);
          }
          canopies.setColorAt(canopyIndex, blossomColor);
          canopyIndex++;
        }
        placed++;
      };

      const roadsideTrees = Math.floor(maxTrees * 0.42);
      for (let i = 0; i < roadsideTrees; i++) {
        const frame = this.path.frameAt((i * 47 + 24) / this.path.length);
        const side = i % 2 === 0 ? 1 : -1;
        const lateral = side * (this.path.halfWidth + 19 + rand() * 15);
        const x = frame.position.x + frame.right.x * lateral;
        const z = frame.position.z + frame.right.z * lateral;
        if (!this.isSafePropLocation(x, z, sakuraClearance)) continue;
        const baseY = this.roadsideY(frame, lateral);
        placeSakura(x, z, baseY);
      }
      for (let attempt = 0; attempt < maxTrees * 8 && placed < maxTrees; attempt++) {
        const x = THREE.MathUtils.lerp(minX, maxX, rand());
        const z = THREE.MathUtils.lerp(minZ, maxZ, rand());
        if (!this.isSafePropLocation(x, z, sakuraClearance)) continue;
        placeSakura(x, z, GROUND_Y);
      }
      trunks.name = 'sakura-trunks';
      branches.name = 'sakura-branches';
      canopies.name = 'sakura-canopies';
      trunks.count = placed;
      branches.count = branchIndex;
      canopies.count = canopyIndex;
      trunks.instanceMatrix.needsUpdate = true;
      branches.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
      this.group.add(trunks, branches, canopies);
      this.buildSakuraPetals(rand);
    }

    if (scenery === 'mountain' && biome !== 'ICE') {
      const rockMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({
          color:
            biome === 'SNOW'
              ? '#dcebf4'
              : biome === 'SAVANNA'
                ? '#8a5c31'
                : biome === 'DESERT'
                  ? '#bd8f50'
                  : '#6d6153',
          roughness: 0.94,
          metalness: 0.06,
        }),
      );
      const rockCount = biome === 'SNOW' ? 26 : 44;
      const rocks = new THREE.InstancedMesh(
        new THREE.DodecahedronGeometry(1, 0),
        rockMaterial,
        rockCount,
      );
      rocks.name = 'mountain-rocks';
      const dummy = new THREE.Object3D();
      let placed = 0;
      for (let attempt = 0; attempt < rockCount * 10 && placed < rockCount; attempt++) {
        const x = THREE.MathUtils.lerp(minX, maxX, rand());
        const z = THREE.MathUtils.lerp(minZ, maxZ, rand());
        const scale = 4 + rand() * 15;
        if (!this.isSafePropLocation(x, z, scale + 8.0)) continue;
        dummy.position.set(x, GROUND_Y + scale * 0.35 - 1, z);
        dummy.rotation.set(rand() * 0.5, rand() * Math.PI * 2, rand() * 0.4);
        dummy.scale.set(scale, scale * (0.55 + rand() * 0.5), scale * 0.8);
        dummy.updateMatrix();
        rocks.setMatrixAt(placed++, dummy.matrix);
      }
      rocks.count = placed;
      rocks.instanceMatrix.needsUpdate = true;
      this.group.add(rocks);
    }

    if (scenery === 'harbor') {
      // Terrain is explicitly split at the shoreline: solid land east of the
      // quay, open water west of it. All towers/palms are constrained to land,
      // while yachts and bridge piers live over the water.
      const landTexture = this.adoptTexture(makeTerrainTexture('harbor', this.biome));
      landTexture.repeat.set(80, 80);
      const landMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({
          map: landTexture,
          color: '#6c7b63',
          roughness: 0.97,
          metalness: 0.02,
        }),
      );
      this.harborLandMaterial = landMaterial;
      const land = new THREE.Mesh(new THREE.BoxGeometry(4500, 6, 9000), landMaterial);
      land.position.set(this.harborShoreX + 2250, this.harborLandTopY - 3, 0);
      land.name = 'harbor-land';
      this.group.add(land);

      const waterMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({
          color: '#031827',
          metalness: 0.82,
          roughness: 0.22,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
        }),
      );
      this.waterMaterial = waterMaterial;
      const water = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), waterMaterial);
      water.rotation.x = -Math.PI / 2;
      water.position.y = GROUND_Y + 0.5;
      this.group.add(water);

      const hullMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({ color: '#e2edf5', roughness: 0.3, metalness: 0.55 }),
      );
      const cabinMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({ color: '#0d2233', roughness: 0.35, metalness: 0.65 }),
      );
      const yachtCount = 22;
      const hulls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), hullMaterial, yachtCount);
      const cabins = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cabinMaterial, yachtCount);
      const mastMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({ color: '#dbe7f0', roughness: 0.4, metalness: 0.5 }),
      );
      const masts = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.06, 0.08, 1, 5),
        mastMaterial,
        12,
      );
      const sailGeometry = new THREE.BufferGeometry();
      sailGeometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 5.2, 0, 7.5, 1.5], 3),
      );
      sailGeometry.setIndex([0, 1, 2]);
      sailGeometry.computeVertexNormals();
      const sailMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({
          color: '#f4f8fb',
          roughness: 0.58,
          metalness: 0.08,
          side: THREE.DoubleSide,
        }),
      );
      const sails = new THREE.InstancedMesh(sailGeometry, sailMaterial, 12);
      masts.name = 'yacht-masts';
      sails.name = 'yacht-sails';
      hulls.name = 'yacht-hulls';
      cabins.name = 'yacht-cabins';
      const dummy = new THREE.Object3D();
      let placed = 0;
      let mastIndex = 0;
      for (let attempt = 0; attempt < 260 && placed < yachtCount; attempt++) {
        const x = THREE.MathUtils.lerp(minX, maxX, rand());
        const z = THREE.MathUtils.lerp(minZ, maxZ, rand());
        if (x > this.harborShoreX - 60) continue;
        if (!this.isSafePropLocation(x, z, 6.0)) continue;
        if (distToTrack(x, z) < 70) continue;
        const length = 7 + rand() * 11;
        const yaw = rand() * Math.PI * 2;
        dummy.position.set(x, GROUND_Y + 1.15, z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(length, 1.4, 2.5 + rand() * 1.7);
        dummy.updateMatrix();
        hulls.setMatrixAt(placed, dummy.matrix);
        dummy.position.y += 1.2;
        dummy.scale.set(length * 0.42, 1.5, 1.7);
        dummy.updateMatrix();
        cabins.setMatrixAt(placed, dummy.matrix);
        if (mastIndex < 12 && placed % 2 === 0) {
          dummy.position.set(x, GROUND_Y + 5.4, z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 6.4, 1);
          dummy.updateMatrix();
          masts.setMatrixAt(mastIndex, dummy.matrix);
          dummy.position.set(x, GROUND_Y + 2.1, z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          sails.setMatrixAt(mastIndex, dummy.matrix);
          mastIndex++;
        }
        placed++;
      }
      hulls.count = placed;
      cabins.count = placed;
      masts.count = mastIndex;
      sails.count = mastIndex;
      hulls.instanceMatrix.needsUpdate = true;
      cabins.instanceMatrix.needsUpdate = true;
      masts.instanceMatrix.needsUpdate = true;
      sails.instanceMatrix.needsUpdate = true;
      this.group.add(hulls, cabins, masts, sails);

      // Palm-lined promenade; trunks and fronds are both instanced.
      const palmStations = Math.floor(this.path.length / 46);
      const trunkMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({ color: '#67513a', roughness: 0.92 }),
      );
      const frondMaterial = this.adoptMaterial(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.8,
          metalness: 0.01,
          side: THREE.DoubleSide,
        }),
      );
      const palmTrunks = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.16, 0.3, 1, 6),
        trunkMaterial,
        palmStations,
      );
      const fronds = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.36, 0.08, 4.1),
        frondMaterial,
        palmStations * 6,
      );
      const palmDummy = new THREE.Object3D();
      const frondColor = new THREE.Color();
      palmTrunks.name = 'palm-trunks';
      fronds.name = 'palm-fronds';
      let palmIndex = 0;
      let frondIndex = 0;
      for (let station = 0; station < palmStations; station++) {
        const frame = this.path.frameAt((station * 46 + 16) / this.path.length);
        const preferred = station % 2 === 0 ? 1 : -1;
        let base: THREE.Vector3 | null = null;
        for (const side of [preferred, -preferred] as const) {
          const lateral = side * (this.path.halfWidth + 13.5);
          const candidate = frame.position.clone().addScaledVector(frame.right, lateral);
          if (candidate.x <= this.harborShoreX + 12) continue;
          if (!this.isSafePropLocation(candidate.x, candidate.z, 4.5)) continue;
          candidate.y = Math.max(this.harborLandTopY, this.roadsideY(frame, lateral));
          base = candidate;
          break;
        }
        if (!base) continue;

        const height = 6 + rand() * 3.8;
        palmDummy.position.set(base.x, base.y + height / 2, base.z);
        palmDummy.rotation.set(0, rand() * Math.PI, 0);
        palmDummy.scale.set(1, height, 1);
        palmDummy.updateMatrix();
        palmTrunks.setMatrixAt(palmIndex++, palmDummy.matrix);

        for (let frond = 0; frond < 6; frond++) {
          const angle = (frond / 6) * Math.PI * 2 + rand() * 0.3;
          const direction = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
          palmDummy.position
            .copy(base)
            .addScaledVector(direction, 1.65)
            .add(new THREE.Vector3(0, height - 0.35, 0));
          palmDummy.rotation.set(-0.18, -angle, 0.14);
          palmDummy.scale.set(1, 1, 1);
          palmDummy.updateMatrix();
          fronds.setMatrixAt(frondIndex, palmDummy.matrix);
          frondColor.setHSL(0.3 + rand() * 0.04, 0.54, 0.25 + rand() * 0.1);
          fronds.setColorAt(frondIndex++, frondColor);
        }
      }
      palmTrunks.count = palmIndex;
      fronds.count = frondIndex;
      palmTrunks.instanceMatrix.needsUpdate = true;
      fronds.instanceMatrix.needsUpdate = true;
      if (fronds.instanceColor) fronds.instanceColor.needsUpdate = true;
      this.group.add(palmTrunks, fronds);
    }
  }

  /**
   * Lightweight Suzuka-only petal field. Each petal is a tiny pentagonal face
   * that slowly rotates and sways while falling; one InstancedMesh keeps it at
   * a single draw call.
   */
  private buildSakuraPetals(rand: () => number): void {
    this.sakuraPetalData.length = 0;
    const count = 420;
    const geometry = new THREE.PlaneGeometry(0.17, 0.26);
    const texture = this.adoptTexture(makeSakuraPetalTexture());
    const material = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        map: texture,
        color: '#ffffff',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        alphaTest: 0.08,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const petals = new THREE.InstancedMesh(geometry, material, count);
    petals.name = 'sakura-petals';
    petals.frustumCulled = false;
    petals.renderOrder = 2;
    petals.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.Color();
    const palette = ['#ffe4ec', '#ffb7c5', '#ff758f', '#f43f5e'];
    for (let i = 0; i < count; i++) {
      this.sakuraPetalData.push({
        baseX: (rand() * 2 - 1) * 48,
        baseZ: (rand() * 2 - 1) * 55,
        span: 4.5 + rand() * 6.5,
        offset: rand() * 11,
        fall: 0.3 + rand() * 0.55,
        swayAmp: 0.35 + rand() * 1.4,
        swaySpeed: 0.35 + rand() * 0.9,
        spinSpeed: 0.3 + rand() * 1.1,
        phase: rand() * Math.PI * 2,
        size: 1.0 + rand() * 1.0,
      });
      color.set(palette[Math.floor(rand() * palette.length)]!);
      petals.setColorAt(i, color);
    }
    if (petals.instanceColor) petals.instanceColor.needsUpdate = true;
    this.sakuraPetals = petals;
    this.updateSakuraPetals(0);
    this.group.add(petals);
  }

  private updateSakuraPetals(time: number, focus?: THREE.Vector3): void {
    const petals = this.sakuraPetals;
    if (!petals) return;
    const origin = focus ?? this.path.frames[0]!.position;
    for (let i = 0; i < this.sakuraPetalData.length; i++) {
      const petal = this.sakuraPetalData[i]!;
      const fall = (time * petal.fall + petal.offset) % petal.span;
      const x =
        origin.x +
        petal.baseX +
        Math.sin(time * petal.swaySpeed + petal.phase) * petal.swayAmp;
      const z =
        origin.z +
        petal.baseZ +
        Math.cos(time * petal.swaySpeed * 0.82 + petal.phase) *
          petal.swayAmp *
          0.7;
      const y = origin.y + 0.8 + (petal.span - fall);
      this.petalDummy.position.set(x, y, z);
      this.petalDummy.rotation.set(
        time * petal.spinSpeed + petal.phase,
        time * petal.spinSpeed * 0.62,
        time * petal.spinSpeed * 0.37,
      );
      this.petalDummy.scale.set(petal.size, petal.size * 0.72, petal.size);
      this.petalDummy.updateMatrix();
      petals.setMatrixAt(i, this.petalDummy.matrix);
    }
    petals.instanceMatrix.needsUpdate = true;
  }

  private buildCity(): void {
    const biome = this.biome;
    const urban = biome === 'CITY';
    const coastal = biome === 'COAST';
    if (!urban && !coastal) return;
    const { path } = this;
    const coarse: THREE.Vector3[] = [];
    for (let i = 0; i < path.count; i += 8) coarse.push(path.frames[i]!.position);
    const bbox = new THREE.Box3();
    for (const p of coarse) bbox.expandByPoint(p);
    bbox.expandByScalar(420);

    const textureA = this.adoptTexture(makeWindowTexture(true));
    const textureB = this.adoptTexture(makeWindowTexture(false));
    const dayTextureA = this.adoptTexture(makeDayWindowTexture(true));
    const dayTextureB = this.adoptTexture(makeDayWindowTexture(false));
    this.cityNightMapA = textureA;
    this.cityNightMapB = textureB;
    this.cityDayMapA = dayTextureA;
    this.cityDayMapB = dayTextureB;
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const materialA = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        map: textureA,
        emissiveMap: textureA,
        emissive: '#ffffff',
        emissiveIntensity: 0.85,
        color: '#9aa6c8',
        roughness: 0.6,
        metalness: 0.4,
      }),
    );
    const materialB = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        map: textureB,
        emissiveMap: textureB,
        emissive: '#ffffff',
        emissiveIntensity: 0.75,
        color: '#b8a9c8',
        roughness: 0.65,
        metalness: 0.35,
      }),
    );
    this.cityMaterialA = materialA;
    this.cityMaterialB = materialB;

    const scenery = this.config.scenery ?? 'city';
    const buildingBaseY = scenery === 'harbor' ? this.harborLandTopY : GROUND_Y;
    const count = urban
      ? this.config.denseCity
        ? 172
        : 110
      : 24;
    const meshA = new THREE.InstancedMesh(geometry, materialA, Math.ceil(count / 2));
    const meshB = new THREE.InstancedMesh(geometry, materialB, Math.ceil(count / 2));
    meshA.name = 'city-buildings-a';
    meshB.name = 'city-buildings-b';
    const foundationMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#22262c',
        roughness: 0.96,
        metalness: 0.04,
      }),
    );
    const foundations = new THREE.InstancedMesh(geometry, foundationMaterial, count);
    foundations.name = 'city-foundations';
    const dummy = new THREE.Object3D();
    let indexA = 0;
    let indexB = 0;
    let foundationIndex = 0;
    let seed = 88213;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    let attempts = 0;
    while (indexA + indexB < count && attempts < 4000) {
      attempts++;
      const x = THREE.MathUtils.lerp(bbox.min.x, bbox.max.x, rand());
      const z = THREE.MathUtils.lerp(bbox.min.z, bbox.max.z, rand());
      if (scenery === 'harbor' && x < this.harborShoreX + 35) continue;
      const width = this.config.denseCity ? 11 + rand() * 18 : 14 + rand() * 24;
      const depth = this.config.denseCity ? 11 + rand() * 20 : 14 + rand() * 24;
      if (!this.isSafePropLocation(x, z, 8 + Math.max(width, depth) * 0.6)) continue;
      const height = urban
        ? this.config.denseCity
          ? 32 + Math.pow(rand(), 1.45) * 160
          : 24 + Math.pow(rand(), 1.8) * 125
        : 10 + Math.pow(rand(), 1.2) * 34;
      const yaw = rand() * Math.PI;
      dummy.position.set(x, buildingBaseY + height / 2, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(width, height, depth);
      dummy.updateMatrix();
      if ((indexA + indexB) % 2 === 0 && indexA < meshA.count) {
        meshA.setMatrixAt(indexA++, dummy.matrix);
      } else if (indexB < meshB.count) {
        meshB.setMatrixAt(indexB++, dummy.matrix);
      } else if (indexA < meshA.count) {
        meshA.setMatrixAt(indexA++, dummy.matrix);
      }

      // Eight-metre concrete foundation keeps the tower rooted into the
      // landscape (or the harbour quay) even on sloped ground.
      dummy.position.set(x, buildingBaseY - 4, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(width + 1.5, 8, depth + 1.5);
      dummy.updateMatrix();
      foundations.setMatrixAt(foundationIndex++, dummy.matrix);
    }
    meshA.count = indexA;
    meshB.count = indexB;
    foundations.count = foundationIndex;
    meshA.instanceMatrix.needsUpdate = true;
    meshB.instanceMatrix.needsUpdate = true;
    foundations.instanceMatrix.needsUpdate = true;
    this.group.add(meshA, meshB, foundations);

    // Rooftop beacons
    const beaconGeometry = new THREE.BoxGeometry(1, 1, 1);
    const beaconMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.config.neonColor, toneMapped: false }),
    );
    const beacons = new THREE.InstancedMesh(beaconGeometry, beaconMaterial, Math.max(1, indexA + indexB));
    let bi = 0;
    const m = new THREE.Matrix4();
    for (const mesh of [meshA, meshB]) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        m.decompose(pos, quat, scale);
        dummy.position.set(pos.x, pos.y + scale.y / 2 + 0.6, pos.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(scale.x * 0.55, 0.4, scale.z * 0.55);
        dummy.updateMatrix();
        beacons.setMatrixAt(bi++, dummy.matrix);
      }
    }
    beacons.count = bi;
    beacons.instanceMatrix.needsUpdate = true;
    this.group.add(beacons);
  }

  /**
   * Automatic trackside chevron boards for every genuinely tight corner.
   * The arrow strip is a repeating procedural canvas texture whose UV offset
   * is animated in update(), so the chevrons visibly flow into the turn.
   */
  private buildChevronSigns(): void {
    const { path } = this;
    const half = path.halfWidth;
    const count = path.count;
    const collectClusters = (
      threshold: number,
    ): { start: number; end: number; peak: number; signed: number }[] => {
      const active: number[] = [];
      for (let i = 0; i < count; i += 4) {
        const curvature = Math.abs(path.frames[i]!.curvature);
        if (curvature >= threshold) active.push(i);
      }
      if (active.length === 0) return [];
      const clusters: { start: number; end: number; peak: number; signed: number }[] = [];
      let clusterStart = active[0]!;
      let previous = active[0]!;
      let peak = Math.abs(path.frames[previous]!.curvature);
      let signed = path.frames[previous]!.curvature;
      const flush = (): void => {
        if (previous - clusterStart >= 8 || peak >= threshold * 1.8) {
          clusters.push({ start: clusterStart, end: previous, peak, signed });
        }
      };
      for (const index of active.slice(1)) {
        if (index - previous <= 26) {
          previous = index;
          const value = path.frames[index]!.curvature;
          if (Math.abs(value) > peak) {
            peak = Math.abs(value);
            signed = value;
          }
        } else {
          flush();
          clusterStart = index;
          previous = index;
          peak = Math.abs(path.frames[index]!.curvature);
          signed = path.frames[index]!.curvature;
        }
      }
      flush();
      return clusters;
    };
    let clusters = collectClusters(0.016);
    // Fast circuits such as Spa and Silverstone rarely exceed the hard-corner
    // threshold. Fall back to their strongest bends so every circuit still
    // carries readable entry markers.
    if (clusters.length < 3) clusters = collectClusters(0.0105);
    if (clusters.length === 0) {
      const peaks = path.frames
        .map((frame, index) => ({
          index,
          value: frame.curvature,
          absolute: Math.abs(frame.curvature),
        }))
        .sort((a, b) => b.absolute - a.absolute);
      const selected: typeof peaks = [];
      for (const peak of peaks) {
        if (selected.every((entry) =>
          Math.min(
            Math.abs(entry.index - peak.index),
            path.count - Math.abs(entry.index - peak.index),
          ) > path.count * 0.09
        )) {
          selected.push(peak);
        }
        if (selected.length >= 4) break;
      }
      clusters = selected.map((peak) => ({
        start: (peak.index - 8 + path.count) % path.count,
        end: (peak.index + 8) % path.count,
        peak: peak.absolute,
        signed: peak.value,
      }));
    }
    if (clusters.length === 0) return;

    const boardTexture = makeChevronFlowTexture('left', '#63f4ff');
    const boardTextureRight = makeChevronFlowTexture('right', '#ffd25a');
    this.adoptTexture(boardTexture);
    this.adoptTexture(boardTextureRight);
    const arrowLeft = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        map: boardTexture,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const arrowRight = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        map: boardTextureRight,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.chevronFlowMaterials.push(arrowLeft, arrowRight);
    const backing = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#090b10',
        roughness: 0.5,
        metalness: 0.65,
      }),
    );
    const edgeLeft = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: '#63f4ff', toneMapped: false }),
    );
    const edgeRight = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: '#ffd25a', toneMapped: false }),
    );
    const postMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#252a31', roughness: 0.52, metalness: 0.72 }),
    );
    const boardGeometry = new THREE.BoxGeometry(4.6, 1.2, 0.1);
    const flowGeometry = new THREE.PlaneGeometry(4.15, 0.76);
    const edgeGeometry = new THREE.BoxGeometry(4.7, 0.075, 0.12);
    const postGeometry = new THREE.BoxGeometry(0.09, 1.4, 0.09);

    let signCount = 0;
    for (const cluster of clusters) {
      if (signCount >= 54) break;
      const isLeft = cluster.signed > 0;
      const outside = isLeft ? 1 : -1;
      const span = (cluster.end - cluster.start) / count;
      const center = (cluster.start / count + span * 0.5 + 1) % 1;
      const offsets = cluster.peak > 0.035
        ? [-0.32, 0, 0.32]
        : [-0.18, 0.18];
      for (const offset of offsets) {
        const progress = (center + span * offset + 1) % 1;
        const frame = path.frameAt(progress);
        const position = frame.position
          .clone()
          .addScaledVector(frame.right, outside * (half + 2.35));
        position.y += 2.05;
        const sign = new THREE.Group();
        sign.position.copy(position);
        const basis = new THREE.Matrix4().makeBasis(
          frame.right,
          UP,
          frame.flatTangent.clone().negate(),
        );
        sign.quaternion.setFromRotationMatrix(basis);

        const board = new THREE.Mesh(boardGeometry, backing);
        sign.add(board);
        const edge = new THREE.Mesh(edgeGeometry, isLeft ? edgeLeft : edgeRight);
        edge.position.y = 0.655;
        sign.add(edge);
        const lowerEdge = edge.clone();
        lowerEdge.position.y = -0.655;
        sign.add(lowerEdge);
        const flow = new THREE.Mesh(flowGeometry, isLeft ? arrowLeft : arrowRight);
        flow.position.z = 0.061;
        sign.add(flow);
        for (const side of [-1, 1] as const) {
          const post = new THREE.Mesh(postGeometry, postMaterial);
          post.position.set(side * 1.55, -1.28, -0.02);
          sign.add(post);
        }
        sign.name = 'chevron-corner-sign';
        this.group.add(sign);
        signCount++;
      }
    }
  }

  /** Resolve the authored biome into a small set of reusable scene rules. */
  private get isFrozen(): boolean {
    return this.biome === 'ICE' || this.biome === 'SNOW';
  }

  private trackBounds(padding: number): {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  } {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < this.path.count; i += 8) {
      const p = this.path.frames[i]!.position;
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    return {
      minX: minX - padding,
      maxX: maxX + padding,
      minZ: minZ - padding,
      maxZ: maxZ + padding,
    };
  }

  private buildBiomeLandmarks(): void {
    if (this.biome === 'ICE') {
      this.buildIcebergs();
      this.buildResearchStation();
      this.buildAurora();
      this.buildSnowfall(820);
      return;
    }
    if (this.biome === 'SNOW') {
      this.buildSnowfall(520);
      return;
    }
    if (this.biome === 'SAVANNA') {
      this.buildAcaciaGrove();
      this.buildDryGrass();
      return;
    }
    if (this.biome === 'DESERT') {
      this.buildHotelDome();
      return;
    }
    if (this.biome === 'PERMANENT') {
      this.buildPitBuilding();
    }
  }

  private buildIcebergs(): void {
    const bounds = this.trackBounds(180);
    const count = 42;
    const geometry = new THREE.ConeGeometry(1, 1, 5, 1);
    const material = this.adoptMaterial(
      new THREE.MeshPhysicalMaterial({
        color: '#8bdcf5',
        roughness: 0.12,
        metalness: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        transparent: true,
        opacity: 0.82,
        envMapIntensity: 1.4,
        flatShading: true,
        side: THREE.DoubleSide,
      }),
    );
    const icebergs = new THREE.InstancedMesh(geometry, material, count);
    icebergs.name = 'icebergs';
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let seed = 71397;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    let placed = 0;
    for (let attempt = 0; attempt < count * 16 && placed < count; attempt++) {
      const x = THREE.MathUtils.lerp(bounds.minX, bounds.maxX, rand());
      const z = THREE.MathUtils.lerp(bounds.minZ, bounds.maxZ, rand());
      const radius = 8 + rand() * 24;
      if (!this.isSafePropLocation(x, z, radius + 12)) continue;
      const height = 24 + rand() * 76;
      dummy.position.set(x, GROUND_Y + height / 2 - 3, z);
      dummy.rotation.set((rand() - 0.5) * 0.18, rand() * Math.PI * 2, (rand() - 0.5) * 0.18);
      dummy.scale.set(radius, height, radius * (0.65 + rand() * 0.45));
      dummy.updateMatrix();
      icebergs.setMatrixAt(placed, dummy.matrix);
      color.setHSL(0.54 + rand() * 0.035, 0.4, 0.68 + rand() * 0.14);
      icebergs.setColorAt(placed, color);
      placed++;
    }
    icebergs.count = placed;
    icebergs.instanceMatrix.needsUpdate = true;
    if (icebergs.instanceColor) icebergs.instanceColor.needsUpdate = true;
    this.group.add(icebergs);

    // Frosted pressure ridges close to the snow shoulder.
    const shardMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#dff8ff',
        roughness: 0.42,
        metalness: 0.08,
        transparent: true,
        opacity: 0.8,
        flatShading: true,
      }),
    );
    const shards = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 4, 1), shardMaterial, 90);
    shards.name = 'ice-pressure-ridges';
    let shardIndex = 0;
    for (let attempt = 0; attempt < 900 && shardIndex < 90; attempt++) {
      const progress = rand();
      const frame = this.path.frameAt(progress);
      const side = rand() > 0.5 ? 1 : -1;
      const lateral = side * (this.path.halfWidth + 8 + rand() * 19);
      const x = frame.position.x + frame.right.x * lateral;
      const z = frame.position.z + frame.right.z * lateral;
      if (!this.isSafePropLocation(x, z, 3.5)) continue;
      const height = 2.4 + rand() * 6.4;
      dummy.position.set(x, this.roadsideY(frame, lateral) + height / 2, z);
      dummy.rotation.set(0, rand() * Math.PI, (rand() - 0.5) * 0.2);
      dummy.scale.set(1.2 + rand() * 2.2, height, 1.1 + rand() * 2);
      dummy.updateMatrix();
      shards.setMatrixAt(shardIndex++, dummy.matrix);
    }
    shards.count = shardIndex;
    shards.instanceMatrix.needsUpdate = true;
    this.group.add(shards);
  }

  private buildResearchStation(): void {
    const bounds = this.trackBounds(150);
    const orange = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#ff7a28',
        emissive: '#ff5a12',
        emissiveIntensity: 0.55,
        roughness: 0.5,
        metalness: 0.28,
      }),
    );
    const metal = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#d9e6ec',
        roughness: 0.32,
        metalness: 0.72,
      }),
    );
    const lamp = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: '#ffe7a6', toneMapped: false }),
    );
    let seed = 55231;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    let placedStations = 0;
    const anchors: { x: number; z: number; y: number }[] = [];
    for (const [progress, side] of [[0.13, 1], [0.57, -1]] as const) {
      const frame = this.path.frameAt(progress);
      for (const distance of [34, 42, 50, 28]) {
        const x = frame.position.x + frame.right.x * side * distance;
        const z = frame.position.z + frame.right.z * side * distance;
        if (!this.isSafePropLocation(x, z, 24)) continue;
        anchors.push({ x, z, y: this.roadsideY(frame, side * distance) - 0.6 });
        break;
      }
    }
    for (let attempt = 0; attempt < 80 && placedStations < 2; attempt++) {
      let x: number;
      let z: number;
      let y = GROUND_Y;
      if (anchors[placedStations]) {
        x = anchors[placedStations]!.x;
        z = anchors[placedStations]!.z;
        y = anchors[placedStations]!.y;
      } else {
        x = THREE.MathUtils.lerp(bounds.minX, bounds.maxX, rand());
        z = THREE.MathUtils.lerp(bounds.minZ, bounds.maxZ, rand());
      }
      if (!this.isSafePropLocation(x, z, 24)) continue;
      const station = new THREE.Group();
      station.position.set(x, y, z);
      station.name = 'polar-research-station';
      const base = new THREE.Mesh(new THREE.CylinderGeometry(10, 11.5, 3, 16), metal);
      base.position.y = 1.5;
      station.add(base);
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(8.2, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
        orange,
      );
      dome.position.y = 3.2;
      dome.scale.y = 0.62;
      station.add(dome);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(8.25, 0.28, 6, 28), lamp);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 3.2;
      station.add(ring);
      for (let i = 0; i < 3; i++) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 3, 8), metal);
        pod.position.set(Math.cos((i / 3) * Math.PI * 2) * 13, 1.5, Math.sin((i / 3) * Math.PI * 2) * 13);
        station.add(pod);
      }
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 18, 6), metal);
      mast.position.set(0, 12, 0);
      station.add(mast);
      const dish = new THREE.Mesh(
        new THREE.SphereGeometry(3.2, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.42),
        metal,
      );
      dish.rotation.x = Math.PI * 0.72;
      dish.position.set(0, 20, 0);
      dish.scale.y = 0.35;
      station.add(dish);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6), lamp);
      beacon.position.set(0, 23, 0);
      station.add(beacon);
      this.group.add(station);
      placedStations++;
    }
  }

  private buildAurora(): void {
    const shader = `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;
      void main() {
        float wave = sin(vUv.x * 12.0 + uTime * 0.32 + sin(vUv.x * 7.0 - uTime * 0.18) * 2.4);
        float curtain = 0.45 + 0.55 * sin(vUv.x * 23.0 - uTime * 0.42 + sin(vUv.x * 9.0));
        float vertical = smoothstep(0.0, 0.24, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));
        float alpha = vertical * (0.38 + 0.3 * wave) * (0.35 + 0.65 * abs(curtain));
        vec3 color = mix(uColorA, uColorB, 0.5 + 0.5 * sin(vUv.x * 4.0 + uTime * 0.12));
        gl_FragColor = vec4(color, max(0.0, alpha) * 1.02);
      }
    `;
    const vertex = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;
    const makeCurtain = (radius: number, height: number, colorA: string, colorB: string, y: number): void => {
      const material = this.adoptMaterial(
        new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uColorA: { value: new THREE.Color(colorA) },
            uColorB: { value: new THREE.Color(colorB) },
          },
          vertexShader: vertex,
          fragmentShader: shader,
          transparent: true,
          depthWrite: false,
          side: THREE.BackSide,
          blending: THREE.AdditiveBlending,
        }),
      );
      this.auroraMaterials.push(material);
      const curtain = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius, height, 64, 1, true),
        material,
      );
      curtain.position.y = y;
      curtain.frustumCulled = false;
      this.group.add(curtain);
    };
    makeCurtain(1650, 320, '#65ffdc', '#9a7dff', 250);
    makeCurtain(2050, 380, '#4bffdc', '#4c7dff', 330);
    makeCurtain(1350, 260, '#a6ffef', '#7e70ff', 235);
  }

  private buildSnowfall(count: number): void {
    const positions = new Float32Array(count * 3);
    const data: {
      x: number;
      y: number;
      z: number;
      speed: number;
      sway: number;
      phase: number;
    }[] = [];
    let seed = 8841;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < count; i++) {
      const x = (rand() * 2 - 1) * 90;
      const z = (rand() * 2 - 1) * 90;
      const y = rand() * 65;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      data.push({
        x,
        y,
        z,
        speed: 4 + rand() * 9,
        sway: 0.5 + rand() * 1.8,
        phase: rand() * Math.PI * 2,
      });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = this.adoptMaterial(
      new THREE.PointsMaterial({
        color: '#f2fdff',
        size: 0.46,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      }),
    );
    const points = new THREE.Points(geometry, material);
    points.name = 'polar-snowfall';
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.snowPoints = points;
    this.snowData.push(...data);
    this.group.add(points);
  }

  private buildAcaciaGrove(): void {
    const bounds = this.trackBounds(260);
    const trunkMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#4b3020', roughness: 0.94 }),
    );
    const canopyMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.88,
        metalness: 0.01,
        flatShading: true,
      }),
    );
    const count = 150;
    const trunks = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.28, 0.7, 1, 6),
      trunkMaterial,
      count,
    );
    const canopies = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 1),
      canopyMaterial,
      count * 3,
    );
    trunks.name = 'acacia-trunks';
    canopies.name = 'acacia-canopies';
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let seed = 21973;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    let placed = 0;
    let canopyIndex = 0;
    const placeAcacia = (x: number, z: number, baseY: number): void => {
      if (placed >= count) return;
      const height = 7 + rand() * 7;
      dummy.position.set(x, baseY + height * 0.45, z);
      dummy.rotation.set(0, rand() * Math.PI, 0);
      dummy.scale.set(1, height * 0.9, 1);
      dummy.updateMatrix();
      trunks.setMatrixAt(placed, dummy.matrix);
      const clusters = 2 + Math.floor(rand() * 2);
      for (let cluster = 0; cluster < 3; cluster++) {
        const spread = cluster < clusters ? 2.4 : 1.4;
        dummy.position.set(
          x + (rand() - 0.5) * spread * 2,
          baseY + height * 0.88 + rand() * 1.3,
          z + (rand() - 0.5) * spread * 2,
        );
        dummy.rotation.set(rand() * 0.2, rand() * Math.PI, rand() * 0.16);
        const radius = 3.2 + rand() * 2.6;
        dummy.scale.set(radius, 0.65 + rand() * 0.25, radius * 0.8);
        dummy.updateMatrix();
        canopies.setMatrixAt(canopyIndex, dummy.matrix);
        color.setHSL(0.22 + rand() * 0.035, 0.35, 0.25 + rand() * 0.1);
        canopies.setColorAt(canopyIndex++, color);
      }
      placed++;
    };

    // A curated roadside avenue guarantees recognisable acacias from the
    // cockpit instead of leaving the entire grove on the distant horizon.
    const roadside = Math.floor(count * 0.26);
    for (let i = 0; i < roadside; i++) {
      const frame = this.path.frameAt((i * 0.041 + 0.012) % 1);
      const side = i % 2 === 0 ? 1 : -1;
      const lateral = side * (this.path.halfWidth + 17 + rand() * 15);
      const x = frame.position.x + frame.right.x * lateral;
      const z = frame.position.z + frame.right.z * lateral;
      if (!this.isSafePropLocation(x, z, 5.6)) continue;
      placeAcacia(x, z, this.roadsideY(frame, lateral));
    }
    for (let attempt = 0; attempt < count * 14 && placed < count; attempt++) {
      const x = THREE.MathUtils.lerp(bounds.minX, bounds.maxX, rand());
      const z = THREE.MathUtils.lerp(bounds.minZ, bounds.maxZ, rand());
      if (!this.isSafePropLocation(x, z, 6.2)) continue;
      placeAcacia(x, z, GROUND_Y);
    }
    trunks.count = placed;
    canopies.count = canopyIndex;
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
    this.group.add(trunks, canopies);
  }

  private buildDryGrass(): void {
    const bounds = this.trackBounds(120);
    const count = 520;
    const material = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#b49452', roughness: 0.98, side: THREE.DoubleSide }),
    );
    const geometry = new THREE.ConeGeometry(0.13, 1, 3);
    const grass = new THREE.InstancedMesh(geometry, material, count);
    grass.name = 'savanna-dry-grass';
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let seed = 77511;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    let placed = 0;
    for (let attempt = 0; attempt < count * 6 && placed < count; attempt++) {
      const x = THREE.MathUtils.lerp(bounds.minX, bounds.maxX, rand());
      const z = THREE.MathUtils.lerp(bounds.minZ, bounds.maxZ, rand());
      if (!this.isSafePropLocation(x, z, 1.1)) continue;
      const height = 0.8 + rand() * 2.2;
      dummy.position.set(x, GROUND_Y + height * 0.5, z);
      dummy.rotation.set(0, rand() * Math.PI, (rand() - 0.5) * 0.18);
      dummy.scale.set(0.8 + rand(), height, 0.8 + rand());
      dummy.updateMatrix();
      grass.setMatrixAt(placed, dummy.matrix);
      color.setHSL(0.1 + rand() * 0.04, 0.35, 0.48 + rand() * 0.1);
      grass.setColorAt(placed, color);
      placed++;
    }
    grass.count = placed;
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
    this.group.add(grass);
  }

  /** Yas-style luminous half-dome over a section of the circuit. */
  private buildHotelDome(): void {
    const { path } = this;
    const half = this.path.halfWidth;
    const start = Math.floor(path.count * 0.08);
    const span = Math.min(path.count - 2, Math.max(48, Math.floor(path.length * 0.036 * 1.4)));
    const archSamples = 18;
    const radius = half + 3.45;
    const positions: number[] = [];
    const indices: number[] = [];
    const ribMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: '#8b6bff', toneMapped: false }),
    );
    const glowMaterial = this.adoptMaterial(
      new THREE.MeshPhysicalMaterial({
        color: '#56e8ff',
        emissive: '#2bbdff',
        emissiveIntensity: 0.36,
        metalness: 0.22,
        roughness: 0.12,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    for (let k = 0; k <= span; k += 4) {
      const frame = path.frames[(start + k) % path.count]!;
      for (let a = 0; a <= archSamples; a++) {
        const theta = (a / archSamples) * Math.PI;
        const p = frame.position
          .clone()
          .addScaledVector(frame.right, Math.cos(theta) * radius);
        p.y += Math.sin(theta) * radius * 0.85 + 0.32;
        positions.push(p.x, p.y, p.z);
      }
    }
    const rows = Math.floor(span / 4) + 1;
    for (let row = 0; row < rows - 1; row++) {
      for (let a = 0; a < archSamples; a++) {
        const a0 = row * (archSamples + 1) + a;
        const a1 = a0 + 1;
        const b0 = (row + 1) * (archSamples + 1) + a;
        const b1 = b0 + 1;
        indices.push(a0, b0, a1, a1, b0, b1);
      }
    }
    const shellGeometry = new THREE.BufferGeometry();
    shellGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    shellGeometry.setIndex(indices);
    shellGeometry.computeVertexNormals();
    const shell = new THREE.Mesh(shellGeometry, glowMaterial);
    shell.name = 'yas-hotel-dome';
    this.group.add(shell);
    this.tunnelVolumes.push({
      start: start / path.count,
      end: (start + span) / path.count,
      wallOffset: radius,
      roofHeight: radius * 0.85 + 0.32,
      arch: true,
    });

    const ribCount = Math.floor(span / 8);
    const ribs = new THREE.InstancedMesh(
      new THREE.TorusGeometry(radius, 0.16, 6, 28, Math.PI),
      ribMaterial,
      ribCount,
    );
    ribs.name = 'yas-hotel-dome-ribs';
    const dummy = new THREE.Object3D();
    for (let i = 0; i < ribCount; i++) {
      const frame = path.frames[(start + i * 8) % path.count]!;
      dummy.position.copy(frame.position);
      dummy.position.y += 0.32;
      const basis = new THREE.Matrix4().makeBasis(frame.right, UP, frame.flatTangent);
      dummy.quaternion.setFromRotationMatrix(basis);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ribs.setMatrixAt(i, dummy.matrix);
    }
    ribs.instanceMatrix.needsUpdate = true;
    this.group.add(ribs);

    const stripGeometry = new THREE.BoxGeometry(0.09, 0.06, 1);
    const strips = new THREE.InstancedMesh(stripGeometry, ribMaterial, ribCount * 2);
    for (let i = 0; i < ribCount; i++) {
      const frame = path.frames[(start + i * 8) % path.count]!;
      for (const side of [-1, 1] as const) {
        dummy.position.copy(frame.position).addScaledVector(frame.right, side * radius);
        dummy.position.y += 0.35;
        dummy.rotation.set(0, Math.atan2(frame.flatTangent.x, frame.flatTangent.z), 0);
        dummy.scale.set(1, 1, 4.5);
        dummy.updateMatrix();
        strips.setMatrixAt(i * 2 + (side > 0 ? 1 : 0), dummy.matrix);
      }
    }
    strips.instanceMatrix.needsUpdate = true;
    this.group.add(strips);
  }

  private buildPitBuilding(): void {
    const { path } = this;
    const half = this.path.halfWidth;
    const candidates: { progress: number; side: number }[] = [
      { progress: 0.075, side: -1 },
      { progress: 0.1, side: 1 },
      { progress: 0.045, side: -1 },
    ];
    let chosen: { frame: TrackFrame; center: THREE.Vector3; yaw: number; tangent: THREE.Vector3 } | null = null;
    for (const candidate of candidates) {
      const frame = path.frameAt(candidate.progress);
      const center = frame.position
        .clone()
        .addScaledVector(frame.right, candidate.side * (half + 28));
      if (!this.isSafePropLocation(center.x, center.z, 22)) continue;
      let safe = true;
      for (const along of [-30, -15, 0, 15, 30]) {
        const x = center.x + frame.flatTangent.x * along;
        const z = center.z + frame.flatTangent.z * along;
        if (!this.isSafePropLocation(x, z, 12)) {
          safe = false;
          break;
        }
      }
      if (!safe) continue;
      const baseY = this.roadsideY(frame, candidate.side * (half + 28));
      center.y = baseY;
      chosen = {
        frame,
        center,
        yaw: Math.atan2(frame.flatTangent.x, frame.flatTangent.z),
        tangent: frame.flatTangent.clone(),
      };
      break;
    }
    if (!chosen) return;

    const bodyMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#d8dde2',
        roughness: 0.5,
        metalness: 0.25,
      }),
    );
    const roofMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#1a2433',
        roughness: 0.35,
        metalness: 0.72,
      }),
    );
    const darkMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#10151d',
        roughness: 0.48,
        metalness: 0.5,
      }),
    );
    const neonMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.config.neonColor, toneMapped: false }),
    );
    const signMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        map: this.adoptTexture(makeSignTexture('PIT LANE', this.config.name, this.config.neonColor)),
        toneMapped: false,
      }),
    );
    const pit = new THREE.Group();
    pit.name = 'pit-building';
    pit.position.copy(chosen.center);
    pit.rotation.y = chosen.yaw;
    const body = new THREE.Mesh(new THREE.BoxGeometry(18, 7.2, 64), bodyMaterial);
    body.position.y = 3.6;
    pit.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(20, 0.45, 66), roofMaterial);
    roof.position.y = 7.4;
    pit.add(roof);
    for (let i = 0; i < 8; i++) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.4, 3.6), darkMaterial);
      door.position.set(-9.05, 2.0, -24 + i * 6.8);
      pit.add(door);
    }
    const ledge = new THREE.Mesh(new THREE.BoxGeometry(19.6, 0.18, 64.8), neonMaterial);
    ledge.position.y = 5.35;
    pit.add(ledge);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(22, 3.6), signMaterial);
    sign.position.set(9.1, 6.1, 0);
    sign.rotation.y = Math.PI / 2;
    pit.add(sign);
    const terrace = new THREE.Mesh(new THREE.BoxGeometry(6, 0.3, 62), roofMaterial);
    terrace.position.set(11, 5.3, 0);
    pit.add(terrace);
    this.group.add(pit);
  }

  /** True while the supplied point is roofed by a tunnel or dome volume. */
  isInsideTunnel(position: THREE.Vector3, margin = 0): boolean {
    if (this.tunnelVolumes.length === 0) return false;
    const projection = this.path.project(position.x, position.z);
    for (const volume of this.tunnelVolumes) {
      if (
        projection.progress < volume.start - margin ||
        projection.progress > volume.end + margin
      ) {
        continue;
      }
      const frame = this.path.frames[projection.index]!;
      const relativeY = position.y - frame.position.y;
      if (relativeY < -0.2 || relativeY > volume.roofHeight + margin) continue;
      const dx = position.x - frame.position.x;
      const dz = position.z - frame.position.z;
      const lateral = dx * frame.right.x + dz * frame.right.z;
      if (volume.arch) {
        const heightRatio = THREE.MathUtils.clamp(
          (Math.max(0, relativeY) - 0.32) / Math.max(0.001, volume.wallOffset * 0.85),
          0,
          1,
        );
        const limit = volume.wallOffset * Math.sqrt(Math.max(0, 1 - heightRatio * heightRatio));
        if (Math.abs(lateral) <= limit + margin) return true;
      } else if (Math.abs(lateral) <= volume.wallOffset + margin) {
        return true;
      }
    }
    return false;
  }

  /**
   * Keeps a chase camera inside the authored tunnel shell. It is applied after
   * the normal camera spring but before look-at, so corner swing cannot place
   * the lens on the far side of a wall.
   */
  clampCameraToTunnel(position: THREE.Vector3): void {
    if (this.tunnelVolumes.length === 0) return;
    const projection = this.path.project(position.x, position.z);
    for (const volume of this.tunnelVolumes) {
      if (
        projection.progress < volume.start - 0.001 ||
        projection.progress > volume.end + 0.001
      ) {
        continue;
      }
      const frame = this.path.frames[projection.index]!;
      const relativeY = position.y - frame.position.y;
      if (relativeY < 0.15 || relativeY > volume.roofHeight + 0.4) continue;
      const dx = position.x - frame.position.x;
      const dz = position.z - frame.position.z;
      const lateral = dx * frame.right.x + dz * frame.right.z;
      let limit = volume.wallOffset - 0.55;
      if (volume.arch) {
        const heightRatio = THREE.MathUtils.clamp(
          (relativeY - 0.32) / Math.max(0.001, volume.wallOffset * 0.85),
          0,
          1,
        );
        limit = volume.wallOffset * Math.sqrt(Math.max(0, 1 - heightRatio * heightRatio)) - 0.5;
      } else {
        position.y = Math.min(position.y, frame.position.y + 4.3);
      }
      const safeLimit = Math.max(1.4, limit);
      if (Math.abs(lateral) > safeLimit) {
        position.addScaledVector(frame.right, Math.sign(lateral) * safeLimit - lateral);
      }
      break;
    }
  }

  private buildTireBarriers(): void {
    const { path } = this;
    const half = path.halfWidth;
    const spacing = 26;
    const stations = Math.max(1, Math.floor((path.length - 12) / spacing));
    const levels = 3;
    const capacity = stations * 2 * levels;
    const tireGeometry = new THREE.TorusGeometry(0.38, 0.13, 6, 12);
    const tireMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.92,
        metalness: 0.03,
      }),
    );
    const tires = new THREE.InstancedMesh(tireGeometry, tireMaterial, capacity);
    tires.name = 'tire-barriers';
    const dummy = new THREE.Object3D();
    const axis = new THREE.Vector3(0, 0, 1);
    const red = new THREE.Color('#d72b3f');
    const white = new THREE.Color('#e8edf1');
    const dark = new THREE.Color('#1a1d22');
    let index = 0;
    for (let station = 0; station < stations; station++) {
      const distance = 10 + station * spacing;
      const frame = path.frameAt(distance / path.length);
      for (const side of [-1, 1] as const) {
        const lateral = side * (half + 2.25);
        const base = frame.position.clone().addScaledVector(frame.right, lateral);
        if (!this.isSafePropLocation(base.x, base.z, 0.8)) continue;
        base.y = this.roadsideY(frame, lateral) + 0.05;
        for (let level = 0; level < levels; level++) {
          dummy.position.set(base.x, base.y + level * 0.25, base.z);
          dummy.quaternion.setFromUnitVectors(axis, frame.right);
          dummy.scale.setScalar(level === 0 ? 0.88 : 0.82);
          dummy.updateMatrix();
          tires.setMatrixAt(index, dummy.matrix);
          const paint = (station + level) % 3 === 0 ? red : (station + level) % 3 === 1 ? white : dark;
          tires.setColorAt(index, paint);
          index++;
        }
      }
    }
    tires.count = index;
    tires.instanceMatrix.needsUpdate = true;
    if (tires.instanceColor) tires.instanceColor.needsUpdate = true;
    this.group.add(tires);
  }

  private buildGrandstands(): void {
    const { path } = this;
    const half = path.halfWidth;
    const progressList = [0.035, 0.19, 0.36, 0.53, 0.69, 0.84];
    const placements: {
      center: THREE.Vector3;
      outward: THREE.Vector3;
      tangent: THREE.Vector3;
      yaw: number;
      baseY: number;
    }[] = [];
    for (let i = 0; i < progressList.length; i++) {
      const frame = path.frameAt(progressList[i]!);
      const preferred = i % 2 === 0 ? 1 : -1;
      for (const side of [preferred, -preferred] as const) {
        const outward = frame.right.clone().multiplyScalar(side);
        const lateral = side * (half + 26);
        const center = frame.position.clone().addScaledVector(frame.right, lateral);
        const tangent = frame.flatTangent.clone();
        if (this.config.scenery === 'harbor' && center.x < this.harborShoreX + 30) {
          continue;
        }
        let safe = true;
        for (const along of [-12, -6, 0, 6, 12]) {
          for (const off of [-5, 0, 5]) {
            const x = center.x + tangent.x * along + outward.x * off;
            const z = center.z + tangent.z * along + outward.z * off;
            if (!this.isSafePropLocation(x, z, 8.0)) {
              safe = false;
              break;
            }
          }
          if (!safe) break;
        }
        if (!safe) continue;
        const baseY =
          this.config.scenery === 'harbor'
            ? this.harborLandTopY
            : this.roadsideY(frame, lateral);
        center.y = baseY;
        placements.push({
          center,
          outward,
          tangent,
          yaw: Math.atan2(tangent.x, tangent.z),
          baseY,
        });
        break;
      }
    }

    const box = new THREE.BoxGeometry(1, 1, 1);
    const tierMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.82,
        metalness: 0.12,
      }),
    );
    const roofMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#151c28',
        roughness: 0.35,
        metalness: 0.62,
      }),
    );
    const supportMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#253040',
        roughness: 0.42,
        metalness: 0.72,
      }),
    );
    const foundationMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#24282d',
        roughness: 0.94,
        metalness: 0.06,
      }),
    );
    const bodyMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: '#121a24',
        emissiveIntensity: 0.3,
        roughness: 0.78,
        metalness: 0.04,
      }),
    );
    const headMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.82,
        metalness: 0.02,
      }),
    );
    const stickMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
    );
    const stadiumLightMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: '#fff1c9', toneMapped: false }),
    );
    const tiers = new THREE.InstancedMesh(box, tierMaterial, placements.length * 5);
    const roofs = new THREE.InstancedMesh(box, roofMaterial, placements.length);
    const supports = new THREE.InstancedMesh(box, supportMaterial, placements.length * 2);
    const foundations = new THREE.InstancedMesh(box, foundationMaterial, placements.length);
    const fansPerTier = 14;
    const fanCapacity = placements.length * 5 * fansPerTier;
    const bodies = new THREE.InstancedMesh(box, bodyMaterial, fanCapacity);
    const heads = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 1),
      headMaterial,
      fanCapacity,
    );
    const sticks = new THREE.InstancedMesh(box, stickMaterial, fanCapacity);
    const stadiumLights = new THREE.InstancedMesh(
      box,
      stadiumLightMaterial,
      placements.length * 3,
    );
    tiers.name = 'grandstand-tiers';
    roofs.name = 'grandstand-roofs';
    supports.name = 'grandstand-supports';
    foundations.name = 'grandstand-foundations';
    bodies.name = 'crowd-bodies';
    heads.name = 'crowd-heads';
    sticks.name = 'crowd-sticks';
    stadiumLights.name = 'grandstand-stadium-lights';
    bodies.frustumCulled = false;
    heads.frustumCulled = false;
    sticks.frustumCulled = false;
    this.crowdBodies = bodies;
    this.crowdHeads = heads;
    this.crowdSticks = sticks;
    this.grandstandCrowd.length = 0;
    this.grandstandExcitement.length = 0;
    this.grandstandCenters.length = 0;
    const dummy = new THREE.Object3D();
    const tierColor = new THREE.Color();
    const bodyColor = new THREE.Color();
    const skinColor = new THREE.Color();
    const stickColor = new THREE.Color();
    const skinTones = ['#e7b18e', '#d99a73', '#c6825c', '#f0c5a5'];
    const darkClothes = ['#141a24', '#1d2430', '#252d3b', '#303746', '#3a404c'];
    const lightClothes = ['#ded9cd', '#ece7db', '#c4cad2', '#d5cfc1', '#b8c0ca'];
    const stickColors = ['#f8f3e4', '#ffd36a'];
    let tierIndex = 0;
    let roofIndex = 0;
    let supportIndex = 0;
    let foundationIndex = 0;
    let bodyIndex = 0;
    let headIndex = 0;
    let stickIndex = 0;
    let stadiumLightIndex = 0;
    let seed = 55123;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    for (const stand of placements) {
      const standIndex = this.grandstandExcitement.length;
      this.grandstandCenters.push(stand.center.clone());
      this.grandstandYaws.push(stand.yaw);
      this.grandstandExcitement.push(0);

      // Concrete plinth extends 8 m below the stand and roots it into any slope.
      const foundationCenter = stand.center.clone().addScaledVector(stand.outward, 2.5);
      foundationCenter.y = stand.baseY - 4;
      dummy.position.copy(foundationCenter);
      dummy.rotation.set(0, stand.yaw, 0);
      dummy.scale.set(10, 8, 30);
      dummy.updateMatrix();
      foundations.setMatrixAt(foundationIndex++, dummy.matrix);

      for (let tier = 0; tier < 5; tier++) {
        const center = stand.center
          .clone()
          .addScaledVector(stand.outward, tier * 1.12);
        center.y = stand.baseY + 0.32 + tier * 0.58;
        dummy.position.copy(center);
        dummy.rotation.set(0, stand.yaw, 0);
        dummy.scale.set(1.3, 0.56, 27);
        dummy.updateMatrix();
        tiers.setMatrixAt(tierIndex, dummy.matrix);
        tierColor.set(tier % 2 === 0 ? '#283446' : '#354356');
        tiers.setColorAt(tierIndex++, tierColor);

        for (let person = 0; person < fansPerTier; person++) {
          const along = -11.5 + (person / (fansPerTier - 1)) * 23 + (rand() - 0.5) * 0.7;
          const bodyBase = center
            .clone()
            .addScaledVector(stand.tangent, along)
            .addScaledVector(stand.outward, 0.18);
          bodyBase.y += 0.28;
          const headBase = bodyBase.clone();
          headBase.y += 0.38;
          headBase.addScaledVector(stand.outward, 0.02);
          const stickBase = bodyBase.clone();
          stickBase.y += 0.73;
          stickBase.addScaledVector(stand.outward, 0.14);
          stickBase.addScaledVector(stand.tangent, 0.08);

          dummy.position.copy(bodyBase);
          dummy.rotation.set(0, stand.yaw, 0);
          dummy.scale.set(0.34, 0.5, 0.29);
          dummy.updateMatrix();
          bodies.setMatrixAt(bodyIndex, dummy.matrix);
          const wardrobe = standIndex % 4 === 0 ? lightClothes : darkClothes;
          bodyColor.set(wardrobe[Math.floor(rand() * wardrobe.length)]!);
          bodies.setColorAt(bodyIndex++, bodyColor);

          dummy.position.copy(headBase);
          dummy.rotation.set(0, stand.yaw, 0);
          dummy.scale.set(0.115, 0.13, 0.115);
          dummy.updateMatrix();
          heads.setMatrixAt(headIndex, dummy.matrix);
          skinColor.set(skinTones[Math.floor(rand() * skinTones.length)]!);
          heads.setColorAt(headIndex++, skinColor);

          dummy.position.copy(stickBase);
          dummy.rotation.set(0, stand.yaw, 0.08);
          dummy.scale.set(0.04, 0.3, 0.04);
          dummy.updateMatrix();
          sticks.setMatrixAt(stickIndex, dummy.matrix);
          stickColor.set(stickColors[Math.floor(rand() * stickColors.length)]!);
          sticks.setColorAt(stickIndex++, stickColor);

          this.grandstandCrowd.push({
            base: bodyBase,
            headBase,
            stickBase,
            phase: rand() * Math.PI * 2,
            column: person,
            yaw: stand.yaw,
            standIndex,
          });
        }
      }
      const roofCenter = stand.center.clone().addScaledVector(stand.outward, 3.2);
      roofCenter.y = stand.baseY + 4.15;
      dummy.position.copy(roofCenter);
      dummy.rotation.set(0, stand.yaw, 0);
      dummy.scale.set(8.2, 0.2, 30);
      dummy.updateMatrix();
      roofs.setMatrixAt(roofIndex++, dummy.matrix);

      // Warm in-roof light bars plus a real point light wash the tiers and
      // crowd below instead of leaving the stand in silhouette.
      for (let row = 0; row < 3; row++) {
        const lightCenter = stand.center
          .clone()
          .addScaledVector(stand.outward, 1.1 + row * 2.0);
        lightCenter.y = stand.baseY + 3.94;
        dummy.position.copy(lightCenter);
        dummy.rotation.set(0, stand.yaw, 0);
        dummy.scale.set(0.12, 0.055, 21.5);
        dummy.updateMatrix();
        stadiumLights.setMatrixAt(stadiumLightIndex++, dummy.matrix);
      }
      const wash = new THREE.PointLight('#ffe4b8', 15, 32, 2);
      wash.position.copy(stand.center).addScaledVector(stand.outward, 2.8);
      wash.position.y = stand.baseY + 3.55;
      this.group.add(wash);

      for (const end of [-1, 1]) {
        const support = stand.center
          .clone()
          .addScaledVector(stand.outward, 5.6)
          .addScaledVector(stand.tangent, end * 12);
        support.y = stand.baseY + 2.1;
        dummy.position.copy(support);
        dummy.rotation.set(0, stand.yaw, 0);
        dummy.scale.set(0.25, 4.2, 0.25);
        dummy.updateMatrix();
        supports.setMatrixAt(supportIndex++, dummy.matrix);
      }
    }
    tiers.count = tierIndex;
    roofs.count = roofIndex;
    supports.count = supportIndex;
    foundations.count = foundationIndex;
    bodies.count = bodyIndex;
    heads.count = headIndex;
    sticks.count = stickIndex;
    stadiumLights.count = stadiumLightIndex;
    for (const mesh of [tiers, roofs, supports, foundations, bodies, heads, sticks, stadiumLights]) {
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (tiers.instanceColor) tiers.instanceColor.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    if (sticks.instanceColor) sticks.instanceColor.needsUpdate = true;
    this.group.add(tiers, roofs, supports, foundations, bodies, heads, sticks, stadiumLights);

    this.confettiPositions.fill(9999);
    const ribbonGeometry = new THREE.PlaneGeometry(1.25, 0.11);
    const ribbonMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const ribbons = new THREE.InstancedMesh(ribbonGeometry, ribbonMaterial, 300);
    ribbons.name = 'grandstand-ribbons';
    ribbons.frustumCulled = false;
    ribbons.renderOrder = 3;
    ribbons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const hidden = new THREE.Object3D();
    hidden.scale.set(0.0001, 0.0001, 0.0001);
    hidden.updateMatrix();
    const white = new THREE.Color('#f8f3e4');
    const goldRibbon = new THREE.Color('#ffd36a');
    for (let i = 0; i < 300; i++) {
      ribbons.setMatrixAt(i, hidden.matrix);
      ribbons.setColorAt(i, i % 3 === 0 ? goldRibbon : white);
    }
    ribbons.instanceMatrix.needsUpdate = true;
    if (ribbons.instanceColor) ribbons.instanceColor.needsUpdate = true;
    this.crowdRibbons = ribbons;
    ribbons.visible = false;
    this.group.add(ribbons);
  }

  get crowdIntensity(): number {
    return this.crowdLevel;
  }

  get crowdProximityLevel(): number {
    return this.crowdProximity;
  }

  triggerCrowdCelebration(): void {
    this.crowdCelebrationUntil = this.crowdLastTime + 9;
    this.confettiTimer = 0;
    for (let i = 0; i < this.grandstandExcitement.length; i++) {
      this.grandstandExcitement[i] = Math.max(1, this.grandstandExcitement[i] ?? 0);
    }
  }

  resetCrowdCelebration(): void {
    this.crowdCelebrationUntil = 0;
    this.crowdLevel = 0;
    this.crowdProximity = 0;
    for (let i = 0; i < this.grandstandExcitement.length; i++) {
      this.grandstandExcitement[i] = 0;
    }
    this.confettiLives.fill(0);
    this.confettiPositions.fill(9999);
    if (this.crowdRibbons) {
      const hidden = new THREE.Object3D();
      hidden.scale.set(0.0001, 0.0001, 0.0001);
      hidden.updateMatrix();
      for (let i = 0; i < 300; i++) this.crowdRibbons.setMatrixAt(i, hidden.matrix);
      this.crowdRibbons.instanceMatrix.needsUpdate = true;
      this.crowdRibbons.visible = false;
    }
  }

  getCelebrationPoints(): THREE.Vector3[] {
    const frame = this.path.frameAt(0);
    const points: THREE.Vector3[] = [
      frame.position.clone().addScaledVector(frame.right, -11),
      frame.position.clone().addScaledVector(frame.right, 11),
      frame.position.clone().addScaledVector(frame.flatTangent, 28).addScaledVector(frame.right, 13),
      frame.position.clone().addScaledVector(frame.flatTangent, 28).addScaledVector(frame.right, -13),
      frame.position.clone().addScaledVector(frame.flatTangent, 56).addScaledVector(frame.right, 20),
      frame.position.clone().addScaledVector(frame.flatTangent, 56).addScaledVector(frame.right, -20),
    ];
    for (const center of this.grandstandCenters.slice(0, 4)) points.push(center.clone());
    return points;
  }

  private updateGrandstandCrowd(time: number, focus?: THREE.Vector3): void {
    const bodies = this.crowdBodies;
    const heads = this.crowdHeads;
    const sticks = this.crowdSticks;
    if (!bodies || !heads || !sticks) return;
    const dt =
      this.crowdLastTime === 0
        ? 0.016
        : THREE.MathUtils.clamp(time - this.crowdLastTime, 0, 0.1);
    this.crowdLastTime = time;
    let level = 0;
    let proximity = 0;
    const celebration = time < this.crowdCelebrationUntil;
    for (let i = 0; i < this.grandstandCenters.length; i++) {
      const center = this.grandstandCenters[i]!;
      let target = 0;
      if (focus) {
        const distance = Math.hypot(focus.x - center.x, focus.z - center.z);
        if (distance < 85) {
          target = 1 - distance / 85;
          proximity = Math.max(proximity, 1 - distance / 85);
        }
      }
      if (celebration) {
        target = 1;
        proximity = 1;
      }
      const current = this.grandstandExcitement[i] ?? 0;
      const next = current + (target - current) * (1 - Math.exp(-4.8 * dt));
      this.grandstandExcitement[i] = next;
      level = Math.max(level, next);
    }
    this.crowdLevel = level;
    this.crowdProximity = proximity;

    for (let i = 0; i < this.grandstandCrowd.length; i++) {
      const fan = this.grandstandCrowd[i]!;
      const excitement = this.grandstandExcitement[fan.standIndex] ?? 0;
      const wave = Math.sin(time * (7.5 + excitement * 7) - fan.column * 0.52 + fan.phase);
      const jump = Math.max(0, wave) * 0.25 * excitement;
      this.crowdDummy.position.set(fan.base.x, fan.base.y + jump, fan.base.z);
      this.crowdDummy.rotation.set(0, fan.yaw, 0);
      this.crowdDummy.scale.set(0.34, 0.5, 0.29);
      this.crowdDummy.updateMatrix();
      bodies.setMatrixAt(i, this.crowdDummy.matrix);

      this.crowdDummy.position.set(
        fan.headBase.x,
        fan.headBase.y + jump,
        fan.headBase.z,
      );
      this.crowdDummy.rotation.set(0, fan.yaw, 0);
      this.crowdDummy.scale.set(0.115, 0.13, 0.115);
      this.crowdDummy.updateMatrix();
      heads.setMatrixAt(i, this.crowdDummy.matrix);

      this.crowdDummy.position.set(
        fan.stickBase.x + Math.cos(time * 7 + fan.phase) * 0.08 * excitement,
        fan.stickBase.y + jump + 0.08 * excitement,
        fan.stickBase.z,
      );
      this.crowdDummy.rotation.set(
        0,
        fan.yaw,
        0.06 + Math.sin(time * 9 + fan.phase) * 0.5 * excitement,
      );
      this.crowdDummy.scale.set(0.04, 0.3, 0.04);
      this.crowdDummy.updateMatrix();
      sticks.setMatrixAt(i, this.crowdDummy.matrix);
    }
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    sticks.instanceMatrix.needsUpdate = true;

    this.confettiTimer -= dt;
    if (this.confettiTimer <= 0) {
      this.confettiTimer = celebration ? 0.14 : 0.24;
      for (let i = 0; i < this.grandstandExcitement.length; i++) {
        const excitement = this.grandstandExcitement[i] ?? 0;
        if (excitement <= 0.28) continue;
        this.spawnRibbons(i, celebration ? 3 : 1);
      }
    }
    this.updateRibbons(dt);
  }

  private spawnRibbons(standIndex: number, amount: number): void {
    if (!this.crowdRibbons) return;
    this.crowdRibbons.visible = true;
    const center = this.grandstandCenters[standIndex];
    const yaw = this.grandstandYaws[standIndex] ?? 0;
    if (!center) return;
    const tangent = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const white = new THREE.Color('#f8f3e4');
    const gold = new THREE.Color('#ffd36a');
    for (let k = 0; k < amount; k++) {
      const slot = this.confettiCursor++ % 300;
      const position = center
        .clone()
        .addScaledVector(tangent, (Math.random() - 0.5) * 21)
        .addScaledVector(right, (Math.random() - 0.5) * 2.4);
      position.y += 3.9 + Math.random() * 1.2;
      this.confettiPositions[slot * 3] = position.x;
      this.confettiPositions[slot * 3 + 1] = position.y;
      this.confettiPositions[slot * 3 + 2] = position.z;
      this.confettiVelocities[slot * 3] = (Math.random() - 0.5) * 0.5;
      this.confettiVelocities[slot * 3 + 1] = -0.42 - Math.random() * 0.34;
      this.confettiVelocities[slot * 3 + 2] = (Math.random() - 0.5) * 0.5;
      this.confettiLives[slot] = 11 + Math.random() * 4.5;
      const color = Math.random() < 0.28 ? gold : white;
      this.confettiColors[slot * 3] = color.r;
      this.confettiColors[slot * 3 + 1] = color.g;
      this.confettiColors[slot * 3 + 2] = color.b;
      this.ribbonRotation[slot * 3] = Math.random() * Math.PI;
      this.ribbonRotation[slot * 3 + 1] = Math.random() * Math.PI;
      this.ribbonRotation[slot * 3 + 2] = Math.random() * Math.PI;
      this.ribbonSpin[slot * 3] = (Math.random() - 0.5) * 0.8;
      this.ribbonSpin[slot * 3 + 1] = (Math.random() - 0.5) * 0.7;
      this.ribbonSpin[slot * 3 + 2] = (Math.random() - 0.5) * 0.55;
      this.ribbonScale[slot * 3] = 0.7 + Math.random() * 0.9;
      this.ribbonScale[slot * 3 + 1] = 0.7 + Math.random() * 0.9;
      this.ribbonScale[slot * 3 + 2] = 1;
      this.crowdRibbons.setColorAt(slot, color);
    }
    if (this.crowdRibbons.instanceColor) this.crowdRibbons.instanceColor.needsUpdate = true;
  }

  private updateRibbons(dt: number): void {
    const ribbons = this.crowdRibbons;
    if (!ribbons) return;
    let hasActive = false;
    for (let i = 0; i < 300; i++) {
      if (this.confettiLives[i]! <= 0) continue;
      hasActive = true;
      this.confettiLives[i] = Math.max(0, this.confettiLives[i]! - dt);
      if (this.confettiLives[i]! <= 0) {
        this.ribbonDummy.position.set(0, 9999, 0);
        this.ribbonDummy.scale.set(0.0001, 0.0001, 0.0001);
        this.ribbonDummy.updateMatrix();
        ribbons.setMatrixAt(i, this.ribbonDummy.matrix);
        continue;
      }
      const phase = this.ribbonRotation[i * 3 + 1]!;
      this.confettiPositions[i * 3] +=
        (this.confettiVelocities[i * 3]! + Math.sin(phase + this.crowdLastTime * 0.8) * 0.16) * dt;
      this.confettiPositions[i * 3 + 1] += this.confettiVelocities[i * 3 + 1]! * dt;
      this.confettiPositions[i * 3 + 2] += this.confettiVelocities[i * 3 + 2]! * dt;
      for (let axis = 0; axis < 3; axis++) {
        this.ribbonRotation[i * 3 + axis]! += this.ribbonSpin[i * 3 + axis]! * dt;
      }
      this.ribbonDummy.position.set(
        this.confettiPositions[i * 3]!,
        this.confettiPositions[i * 3 + 1]!,
        this.confettiPositions[i * 3 + 2]!,
      );
      this.ribbonDummy.rotation.set(
        this.ribbonRotation[i * 3]!,
        this.ribbonRotation[i * 3 + 1]!,
        this.ribbonRotation[i * 3 + 2]!,
      );
      this.ribbonDummy.scale.set(
        this.ribbonScale[i * 3]!,
        this.ribbonScale[i * 3 + 1]!,
        1,
      );
      this.ribbonDummy.updateMatrix();
      ribbons.setMatrixAt(i, this.ribbonDummy.matrix);
    }
    if (hasActive) ribbons.instanceMatrix.needsUpdate = true;
    else ribbons.visible = false;
  }

  private buildAdGantries(): void {
    const { path } = this;
    const half = path.halfWidth;
    const sponsors: [string, string][] = [
      ['VELOCITY FUEL', 'NITRO ENERGY'],
      ['NEON GRID', 'PRO CIRCUIT'],
      ['APEX TYRES', 'GRIP WITHOUT LIMITS'],
    ];
    const dark = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#0b0e18', roughness: 0.45, metalness: 0.8 }),
    );
    const neon = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.config.neonColor, toneMapped: false }),
    );
    const accent = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.accentColor.getStyle(), toneMapped: false }),
    );
    const progresses = [0.13, 0.46, 0.79];
    for (let i = 0; i < progresses.length; i++) {
      const frame = path.frameAt(progresses[i]!);
      const leftX = frame.position.x - frame.right.x * (half + 2.5);
      const leftZ = frame.position.z - frame.right.z * (half + 2.5);
      const rightX = frame.position.x + frame.right.x * (half + 2.5);
      const rightZ = frame.position.z + frame.right.z * (half + 2.5);
      if (
        !this.isSafePropLocation(leftX, leftZ, 0.6) ||
        !this.isSafePropLocation(rightX, rightZ, 0.6)
      ) {
        continue;
      }
      if (
        this.config.scenery === 'harbor' &&
        (leftX < this.harborShoreX + 1 || rightX < this.harborShoreX + 1)
      ) {
        continue;
      }
      const gate = new THREE.Group();
      const pillarBaseY = Math.min(
        this.roadsideY(frame, -(half + 2.5)),
        this.roadsideY(frame, half + 2.5),
      );
      gate.position.set(frame.position.x, pillarBaseY, frame.position.z);
      const basis = new THREE.Matrix4().makeBasis(frame.right, UP, frame.flatTangent);
      gate.quaternion.setFromRotationMatrix(basis);
      gate.name = 'ad-gantry';
      for (const side of [-1, 1] as const) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 7.2, 0.62), dark);
        pillar.position.set(side * (half + 2.5), 3.6, 0);
        gate.add(pillar);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 7, 0.1), neon);
        strip.position.set(side * (half + 2.9), 3.6, 0.38);
        gate.add(strip);
        const strip2 = strip.clone();
        strip2.material = accent;
        strip2.position.z = -0.38;
        gate.add(strip2);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 5.2, 0.5, 0.8), dark);
      beam.position.set(0, 6.9, 0);
      gate.add(beam);
      const topStrip = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 5.2, 0.06, 0.1), neon);
      topStrip.position.set(0, 6.62, 0.46);
      gate.add(topStrip);

      const texture = this.adoptTexture(
        makeSignTexture(sponsors[i]![0], sponsors[i]![1], this.config.neonColor),
      );
      const signMaterial = this.adoptMaterial(
        new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          toneMapped: false,
          side: THREE.FrontSide,
        }),
      );
      const signGeometry = new THREE.PlaneGeometry(half * 1.45, half * 0.27);
      const front = new THREE.Mesh(signGeometry, signMaterial);
      front.position.set(0, 6.0, 0.43);
      gate.add(front);
      const back = new THREE.Mesh(signGeometry, signMaterial);
      back.position.set(0, 6.0, -0.43);
      back.rotation.y = Math.PI;
      gate.add(back);
      this.group.add(gate);
    }
  }

  private buildCauseway(): void {
    const { path, config } = this;
    const half = path.halfWidth;
    const steel = this.adoptMaterial(
      new THREE.MeshStandardMaterial({
        color: '#283747',
        metalness: 0.82,
        roughness: 0.32,
      }),
    );
    const cable = this.adoptMaterial(
      new THREE.LineBasicMaterial({
        color: config.neonColor,
        transparent: true,
        opacity: 0.8,
        toneMapped: false,
      }),
    );
    const box = new THREE.BoxGeometry(1, 1, 1);
    const towerGeometry = new THREE.CylinderGeometry(0.7, 1.1, 24, 8);
    for (const progress of [0.1, 0.24, 0.4, 0.58, 0.74, 0.9]) {
      const frame = path.frameAt(progress);
      const yaw = Math.atan2(frame.flatTangent.x, frame.flatTangent.z);
      for (const side of [-1, 1]) {
        const base = frame.position
          .clone()
          .addScaledVector(frame.right, side * (half + 3.8));
        const tower = new THREE.Mesh(towerGeometry, steel);
        tower.position.set(base.x, frame.position.y + 12, base.z);
        tower.rotation.y = yaw;
        this.group.add(tower);
        const top = new THREE.Vector3(base.x, frame.position.y + 23.5, base.z);
        const deck = frame.position
          .clone()
          .addScaledVector(frame.right, side * (half + 0.3));
        deck.y += 8.8;
        const cableGeometry = new THREE.BufferGeometry().setFromPoints([top, deck]);
        this.group.add(new THREE.Line(cableGeometry, cable));
      }
      const beam = new THREE.Mesh(box, steel);
      beam.position.copy(frame.position);
      beam.position.y += 9.2;
      beam.rotation.y = yaw;
      beam.scale.set(half * 2 + 8.4, 0.38, 0.62);
      this.group.add(beam);
    }
  }

  private buildBrakeBoards(): void {
    const { path } = this;
    const half = path.halfWidth;
    const count = path.count;
    const threshold = 0.0085;
    const maxima: { index: number; curvature: number }[] = [];
    for (let i = 2; i < count - 2; i += 2) {
      const c = Math.abs(path.frames[i]!.curvature);
      if (c < threshold) continue;
      const prev = Math.abs(path.frames[(i - 2 + count) % count]!.curvature);
      const next = Math.abs(path.frames[(i + 2) % count]!.curvature);
      if (c >= prev && c >= next) maxima.push({ index: i, curvature: c });
    }
    maxima.sort((a, b) => b.curvature - a.curvature);
    const selected: { index: number; curvature: number }[] = [];
    const minGap = Math.round(150 / path.stepLength);
    for (const candidate of maxima) {
      if (
        selected.every((entry) => {
          const delta = Math.abs(entry.index - candidate.index);
          return Math.min(delta, count - delta) > minGap;
        })
      ) {
        selected.push(candidate);
        if (selected.length >= 6) break;
      }
    }
    if (selected.length === 0) return;

    const boardMaterials = new Map<number, THREE.MeshBasicMaterial>();
    for (const distance of [150, 100, 50]) {
      const texture = this.adoptTexture(
        makeBrakeBoardTexture(distance, this.config.neonColor),
      );
      boardMaterials.set(
        distance,
        this.adoptMaterial(
          new THREE.MeshBasicMaterial({
            map: texture,
            toneMapped: false,
            side: THREE.FrontSide,
          }),
        ),
      );
    }
    const postMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#3b4656', roughness: 0.5, metalness: 0.65 }),
    );
    const postGeometry = new THREE.BoxGeometry(0.12, 2.4, 0.12);
    const boardGeometry = new THREE.PlaneGeometry(1.8, 1.35);

    for (const corner of selected) {
      let entry = corner.index;
      for (let step = 0; step < 90; step++) {
        const candidate = (entry - 1 + count) % count;
        if (Math.abs(path.frames[candidate]!.curvature) < threshold * 0.55) break;
        entry = candidate;
      }
      const side = corner.curvature >= 0 ? -1 : 1;
      for (const distance of [150, 100, 50]) {
        const progress = path.wrapProgress((entry * path.stepLength - distance) / path.length);
        const frame = path.frameAt(progress);
        const localX = side * (half + 3.2);
        const worldX = frame.position.x + frame.right.x * localX;
        const worldZ = frame.position.z + frame.right.z * localX;
        if (!this.isSafePropLocation(worldX, worldZ, 0.8)) continue;
        const group = new THREE.Group();
        group.position.set(frame.position.x, this.roadsideY(frame, localX), frame.position.z);
        const basis = new THREE.Matrix4().makeBasis(frame.right, UP, frame.flatTangent);
        group.quaternion.setFromRotationMatrix(basis);

        const post = new THREE.Mesh(postGeometry, postMaterial);
        post.position.set(localX, 1.2, 0);
        group.add(post);

        const board = new THREE.Mesh(boardGeometry, boardMaterials.get(distance)!);
        board.position.set(localX, 2.35, 0.02);
        board.rotation.y = Math.PI;
        group.add(board);
        group.name = 'brake-board';
        this.group.add(group);
      }
    }
  }

  private buildTrackLights(): void {
    const { path } = this;
    const spacing = 42;
    const half = path.halfWidth;
    const count = Math.max(1, Math.floor((path.length - 6) / spacing)) * 2;
    const poleGeometry = new THREE.CylinderGeometry(0.11, 0.16, 6.4, 6);
    const armGeometry = new THREE.BoxGeometry(2.2, 0.09, 0.09);
    const glowGeometry = new THREE.BoxGeometry(1.05, 0.12, 0.32);
    const poleMaterial = this.adoptMaterial(
      new THREE.MeshStandardMaterial({ color: '#202936', roughness: 0.38, metalness: 0.8 }),
    );
    const glowMaterial = this.adoptMaterial(
      new THREE.MeshBasicMaterial({ color: this.config.neonColor, toneMapped: false }),
    );
    this.lampGlowMaterial = glowMaterial;
    const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, count);
    const arms = new THREE.InstancedMesh(armGeometry, poleMaterial, count);
    const glows = new THREE.InstancedMesh(glowGeometry, glowMaterial, count);
    poles.name = 'street-light-poles';
    arms.name = 'street-light-arms';
    glows.name = 'street-light-heads';
    const dummy = new THREE.Object3D();
    let index = 0;
    for (let d = 0; d < path.length - 6; d += spacing) {
      const frame = path.frameAt(d / path.length);
      const yaw = Math.atan2(frame.flatTangent.x, frame.flatTangent.z);
      for (const side of [-1, 1] as const) {
        const lateral = side * (half + 2.9);
        const p = frame.position.clone().addScaledVector(frame.right, lateral);
        if (!this.isSafePropLocation(p.x, p.z, 0.5)) continue;
        p.y = this.roadsideY(frame, lateral);
        dummy.position.set(p.x, p.y + 3.2, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(index, dummy.matrix);

        const arm = p.clone().addScaledVector(frame.right, -side * 1.05);
        dummy.position.set(arm.x, p.y + 6.3, arm.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        arms.setMatrixAt(index, dummy.matrix);

        const lamp = p.clone().addScaledVector(frame.right, -side * 2.15);
        dummy.position.set(lamp.x, p.y + 6.25, lamp.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        glows.setMatrixAt(index, dummy.matrix);
        index++;
      }
    }
    poles.count = index;
    arms.count = index;
    glows.count = index;
    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    this.group.add(poles, arms, glows);
  }

  /** Weather-specific sky, city emissive, surfaces and street furniture. */
  setWeather(weather: WeatherType): void {
    this.weather = weather;
    const wet = weather === 'HEAVY_RAIN';
    const sunset = weather === 'SUNSET_CLEAR';
    const daylight = weather === 'DAYLIGHT_CLEAR';
    const scenery = this.config.scenery ?? 'city';
    const biome = this.biome;
    const polarNight = biome === 'ICE' && !daylight && !sunset;

    const top = new THREE.Color(
      polarNight
        ? '#02091f'
        : daylight
          ? '#1d4ed8'
          : sunset
            ? '#2b1055'
            : wet
              ? '#0f172a'
              : '#050814',
    );
    const bottom = new THREE.Color(
      polarNight
        ? '#0a2641'
        : daylight
          ? '#bae6fd'
          : sunset
            ? '#ff7b00'
            : wet
              ? '#1b2a3a'
              : '#08142a',
    );
    const glow = new THREE.Color(
      polarNight
        ? '#4bffd8'
        : daylight
          ? '#e0f2fe'
          : sunset
            ? '#ffb347'
            : wet
              ? '#a9c7ff'
              : this.config.neonColor,
    );
    if (this.skyMaterial) {
      (this.skyMaterial.uniforms.topColor!.value as THREE.Color).copy(top);
      (this.skyMaterial.uniforms.bottomColor!.value as THREE.Color).copy(bottom);
      (this.skyMaterial.uniforms.glowColor!.value as THREE.Color).copy(glow);
    }

    if (this.stars) this.stars.visible = !daylight;
    if (this.clouds) this.clouds.visible = daylight;
    if (this.sunDisc) this.sunDisc.visible = sunset;
    if (this.daySunDisc) {
      this.daySunDisc.visible = daylight;
      this.daySunDisc.position.copy(this.daySunAnchor);
    }

    if (this.cityMaterialA) {
      const map = daylight ? this.cityDayMapA : this.cityNightMapA;
      if (map) {
        this.cityMaterialA.map = map;
        this.cityMaterialA.emissiveMap = map;
        this.cityMaterialA.needsUpdate = true;
      }
      this.cityMaterialA.emissiveIntensity = daylight
        ? 0.045
        : sunset
          ? 1.18
          : wet
            ? 0.46
            : 2.15;
      this.cityMaterialA.color.set(
        daylight ? '#e7eef4' : sunset ? '#b6a9c8' : wet ? '#7b8ca3' : '#9aa6c8',
      );
    }
    if (this.cityMaterialB) {
      const map = daylight ? this.cityDayMapB : this.cityNightMapB;
      if (map) {
        this.cityMaterialB.map = map;
        this.cityMaterialB.emissiveMap = map;
        this.cityMaterialB.needsUpdate = true;
      }
      this.cityMaterialB.emissiveIntensity = daylight
        ? 0.04
        : sunset
          ? 1.05
          : wet
            ? 0.4
            : 1.95;
      this.cityMaterialB.color.set(
        daylight ? '#e9eef0' : sunset ? '#c1b2c6' : wet ? '#8795a8' : '#b8a9c8',
      );
    }

    const terrainTints: Record<TrackScenery, [string, string, string, string]> = {
      forest: ['#e5f1d4', '#eed6ac', '#223026', '#2b3533'],
      mountain: ['#d9ccba', '#e2c6a2', '#2a2723', '#323536'],
      harbor: ['#fff0ce', '#ffd9a3', '#2a3240', '#303b45'],
      city: ['#c9d9bd', '#d9b995', '#202b3a', '#2a3442'],
    };
    const biomeTints: Partial<
      Record<TrackBiome, readonly [string, string, string, string]>
    > = {
      ICE: ['#f7fdff', '#eef9ff', '#e2eef7', '#e8f3fa'],
      SNOW: ['#f4fbff', '#e9f3f9', '#dde9f1', '#e4eff6'],
      SAVANNA: ['#d7b26a', '#cc8b4d', '#70502c', '#5e4628'],
      DESERT: ['#f4d99c', '#e2b268', '#78592f', '#684d2b'],
      PERMANENT: ['#d3e1c1', '#d9c8a3', '#263324', '#2c3730'],
      COAST: ['#f2dfb4', '#e6c28b', '#2a2c31', '#2e3738'],
    };
    const [dayTint, sunsetTint, midnightTint, stormTint] =
      biomeTints[biome] ??
      (this.config.snow
        ? (['#f2fbff', '#e1eef6', '#dfeaf2', '#e6f1f7'] as const)
        : terrainTints[scenery]);
    const tint = daylight
      ? dayTint
      : sunset
        ? sunsetTint
        : wet
          ? stormTint
          : midnightTint;
    if (this.terrainMaterial) this.terrainMaterial.color.set(tint);
    if (this.shoulderMaterial) {
      this.shoulderMaterial.color.set(
        daylight
          ? dayTint
          : sunset
            ? sunsetTint
            : wet
              ? stormTint
              : midnightTint,
      );
    }

    if (this.roadMaterial) {
      if (this.isFrozen) {
        this.roadMaterial.map = this.baseAsphalt;
        this.roadMaterial.color.set(
          biome === 'ICE' ? '#d6f6ff' : '#e1edf4',
        );
        this.roadMaterial.roughness =
          biome === 'ICE' ? (wet ? 0.045 : 0.1) : wet ? 0.16 : 0.27;
        this.roadMaterial.metalness = biome === 'ICE' ? 0.62 : 0.38;
        this.roadMaterial.envMapIntensity = biome === 'ICE' ? 2.1 : 1.35;
      } else {
        this.roadMaterial.map = daylight ? this.daylightAsphalt : this.baseAsphalt;
        this.roadMaterial.color.set(daylight ? '#eef2f5' : '#ffffff');
        this.roadMaterial.roughness = daylight ? 0.8 : wet ? 0.26 : sunset ? 0.5 : 0.68;
        this.roadMaterial.metalness = daylight ? 0.12 : wet ? 0.66 : sunset ? 0.42 : 0.28;
        this.roadMaterial.envMapIntensity = daylight ? 0.7 : wet ? 1.25 : sunset ? 1.15 : 1;
      }
      this.roadMaterial.needsUpdate = true;
    }

    for (const kerb of this.neonKerbs) kerb.visible = !daylight;
    for (const kerb of this.daylightKerbs) kerb.visible = daylight;

    if (this.edgeLineMaterial) {
      this.edgeLineMaterial.color.set(daylight ? '#f1f5f9' : this.config.neonColor);
    }
    if (this.edgeGlowMaterial) {
      this.edgeGlowMaterial.color.set(daylight ? '#ffffff' : this.config.neonColor);
      this.edgeGlowMaterial.opacity = daylight ? 0.035 : 0.16;
    }
    if (this.railWallMaterial) {
      this.railWallMaterial.color.set(daylight ? '#8fa0b0' : this.config.neonColor);
      this.railWallMaterial.opacity = daylight ? 0.2 : 0.12;
    }
    if (this.railTopMaterial) {
      this.railTopMaterial.color.set(daylight ? '#dce5ed' : this.config.neonColor);
    }
    if (this.railPostMaterial) {
      this.railPostMaterial.color.set(daylight ? '#c5cfd9' : this.config.neonColor);
      this.railPostMaterial.opacity = daylight ? 0.92 : 0.65;
    }
    if (this.lampGlowMaterial) {
      this.lampGlowMaterial.color.set(daylight ? '#d8e0e6' : this.config.neonColor);
    }
    if (this.waterMaterial) {
      this.waterMaterial.color.set(
        daylight ? '#2b8fbe' : sunset ? '#16536d' : wet ? '#132433' : '#031827',
      );
      this.waterMaterial.metalness = daylight ? 0.16 : wet ? 0.35 : 0.82;
      this.waterMaterial.roughness = daylight ? 0.32 : wet ? 0.28 : 0.22;
      this.waterMaterial.envMapIntensity = daylight ? 0.45 : wet ? 0.55 : 1;
    }
    if (this.hillMaterial) {
      const hillTint =
        biome === 'ICE' || biome === 'SNOW'
          ? daylight
            ? '#f2fbff'
            : wet
              ? '#b7ccd8'
              : '#a8c4d3'
          : biome === 'SAVANNA'
            ? daylight
              ? '#a8753d'
              : '#51371f'
            : biome === 'DESERT'
              ? daylight
                ? '#d2a25d'
                : '#5c4327'
              : biome === 'PERMANENT'
                ? daylight
                  ? '#60794e'
                  : '#233022'
                : biome === 'COAST'
                  ? daylight
                    ? '#6e8157'
                    : '#243028'
                  : daylight
                    ? scenery === 'mountain'
                      ? '#7b6c57'
                      : scenery === 'harbor'
                        ? '#6f7a52'
                        : '#567047'
                    : sunset
                      ? '#6b5840'
                      : wet
                        ? '#202a2a'
                        : '#19231f';
      this.hillMaterial.color.set(hillTint);
    }
    if (this.harborLandMaterial) {
      this.harborLandMaterial.color.set(
        biome === 'DESERT'
          ? daylight
            ? '#e0c184'
            : '#6e542f'
          : biome === 'COAST'
            ? daylight
              ? '#e2c994'
              : '#5b4a30'
            : daylight
              ? '#a4b08b'
              : sunset
                ? '#b79a70'
                : wet
                  ? '#2b3335'
                  : '#1c2731',
      );
    }

    if (this.wetMaterial) {
      this.wetMaterial.opacity = wet ? 0.18 : 0;
    }
    if (this.wetOverlay) {
      this.wetOverlay.visible = wet;
    }
  }

  get currentWeather(): WeatherType {
    return this.weather;
  }

  /** Gentle pulse animation for boost pads. */
  update(time: number, focus?: THREE.Vector3): void {
    for (let i = 0; i < this.boostPads.length; i++) {
      const pad = this.boostPads[i]!;
      const material = pad.mesh.material as THREE.MeshBasicMaterial;
      material.opacity = 0.62 + Math.sin(time * 4.2 + i * 1.7) * 0.28;
    }
    for (const material of this.chevronFlowMaterials) {
      if (material.map) material.map.offset.x = -(time * 0.52) % 1;
    }
    for (const material of this.auroraMaterials) {
      material.uniforms.uTime!.value = time;
    }
    if (this.isFrozen && this.snowPoints) {
      const origin = focus ?? this.path.frames[0]!.position;
      const sheltered = this.isInsideTunnel(origin, 0.002);
      this.snowPoints.visible = !sheltered;
      this.snowPoints.position.set(origin.x, origin.y - 12, origin.z);
      const attribute = this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < this.snowData.length; i++) {
        const particle = this.snowData[i]!;
        let y = (particle.y - time * particle.speed) % 65;
        if (y < 0) y += 65;
        const x = particle.x + Math.sin(time * 0.7 + particle.phase) * particle.sway;
        const z = particle.z + Math.cos(time * 0.5 + particle.phase * 1.3) * particle.sway * 0.6;
        attribute.setXYZ(i, x, y, z);
      }
      attribute.needsUpdate = true;
    }
    this.updateSakuraPetals(time, focus);
    this.updateGrandstandCrowd(time, focus);
  }

  /**
   * Full-loop sanity audit used by the visual QA pass. It checks every terrain
   * vertex against the lowest nearby road, samples the asphalt ribbon for
   * terrain overhangs, and re-validates every instanced prop and support column.
   */
  auditGeometry(coverageSamples = 60): {
    terrainVertices: number;
    terrainVerticesAboveRoad: number;
    terrainRoadSamples: number;
    terrainOverRoadRays: number;
    treeOnRoad: number;
    sakuraCanopyOnRoad: number;
    palmOnRoad: number;
    palmInSea: number;
    buildingOnRoad: number;
    buildingFootprintInSea: number;
    standOnRoad: number;
    standInSea: number;
    tireOnRoad: number;
    lightOnRoad: number;
    hillOnRoad: number;
    mountainIntrusion: number;
    rockIntrusion: number;
    supportOnLowerRoad: number;
    sidePierOnLowerRoad: number;
    portalColumnOnRoad: number;
    icebergOnRoad: number;
    acaciaOnRoad: number;
    researchOnRoad: number;
    pitOnRoad: number;
  } {
    const half = this.path.halfWidth;
    const dummy = new THREE.Object3D();
    const matrix = new THREE.Matrix4();
    const result = {
      terrainVertices: 0,
      terrainVerticesAboveRoad: 0,
      terrainRoadSamples: 0,
      terrainOverRoadRays: 0,
      treeOnRoad: 0,
      sakuraCanopyOnRoad: 0,
      palmOnRoad: 0,
      palmInSea: 0,
      buildingOnRoad: 0,
      buildingFootprintInSea: 0,
      standOnRoad: 0,
      standInSea: 0,
      tireOnRoad: 0,
      lightOnRoad: 0,
      hillOnRoad: 0,
      mountainIntrusion: 0,
      rockIntrusion: 0,
      supportOnLowerRoad: 0,
      sidePierOnLowerRoad: 0,
      portalColumnOnRoad: 0,
      icebergOnRoad: 0,
      acaciaOnRoad: 0,
      researchOnRoad: 0,
      pitOnRoad: 0,
    };

    for (const shoulder of this.terrainShoulders) {
      const attribute = shoulder.geometry.getAttribute('position');
      for (let i = 0; i < attribute.count; i++) {
        const x = attribute.getX(i);
        const z = attribute.getZ(i);
        const floor = this.clearance.lowestRoadY(x, z, half + 6.0);
        if (floor === null) continue;
        result.terrainVertices++;
        if (attribute.getY(i) > floor - 0.6 + 0.015) result.terrainVerticesAboveRoad++;
      }
    }

    const iterate = (
      name: string,
      visit: (position: THREE.Vector3, scale: THREE.Vector3) => void,
    ): void => {
      const object = this.group.getObjectByName(name);
      if (!(object instanceof THREE.InstancedMesh)) return;
      for (let i = 0; i < object.count; i++) {
        object.getMatrixAt(i, matrix);
        matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
        visit(dummy.position, dummy.scale);
      }
    };

    iterate('conifer-trunks', (position) => {
      if (!this.isSafePropLocation(position.x, position.z, 4.5)) result.treeOnRoad++;
    });
    iterate('sakura-trunks', (position) => {
      if (!this.isSafePropLocation(position.x, position.z, 12.0)) result.treeOnRoad++;
    });
    const canopyObject = this.group.getObjectByName('sakura-canopies');
    if (canopyObject instanceof THREE.InstancedMesh) {
      canopyObject.geometry.computeBoundingBox();
      const bounds = canopyObject.geometry.boundingBox;
      if (bounds) {
        const ex = Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x));
        const ez = Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z));
        for (let i = 0; i < canopyObject.count; i++) {
          canopyObject.getMatrixAt(i, matrix);
          matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
          const radius = Math.max(
            ex * Math.abs(dummy.scale.x),
            ez * Math.abs(dummy.scale.z),
          );
          if (!this.isSafePropLocation(dummy.position.x, dummy.position.z, radius + 0.5)) {
            result.sakuraCanopyOnRoad++;
          }
        }
      }
    }
    iterate('palm-trunks', (position) => {
      if (!this.isSafePropLocation(position.x, position.z, 4.5)) result.palmOnRoad++;
      if (this.config.scenery === 'harbor' && position.x <= this.harborShoreX + 1) {
        result.palmInSea++;
      }
    });
    for (const name of ['city-buildings-a', 'city-buildings-b']) {
      iterate(name, (position, scale) => {
        if (
          !this.isSafePropLocation(
            position.x,
            position.z,
            8 + Math.max(scale.x, scale.z) * 0.6,
          )
        ) {
          result.buildingOnRoad++;
        }
        if (
          this.config.scenery === 'harbor' &&
          position.x - scale.x * 0.5 <= this.harborShoreX + 1
        ) {
          result.buildingFootprintInSea++;
        }
      });
    }
    iterate('grandstand-foundations', (position) => {
      if (!this.isSafePropLocation(position.x, position.z, 8.0)) result.standOnRoad++;
      if (this.config.scenery === 'harbor' && position.x < this.harborShoreX + 1) {
        result.standInSea++;
      }
    });
    iterate('tire-barriers', (position) => {
      if (!this.isSafePropLocation(position.x, position.z, 0.8)) result.tireOnRoad++;
    });
    iterate('street-light-poles', (position) => {
      if (!this.isSafePropLocation(position.x, position.z, 0.5)) result.lightOnRoad++;
    });
    iterate('terrain-hills', (position, scale) => {
      if (
        !this.isSafePropLocation(
          position.x,
          position.z,
          8 + Math.max(scale.x, scale.z),
        )
      ) {
        result.hillOnRoad++;
      }
    });
    const auditLargeFormation = (
      name: string,
      target: 'mountainIntrusion' | 'rockIntrusion',
    ): void => {
      const object = this.group.getObjectByName(name);
      if (!(object instanceof THREE.InstancedMesh)) return;
      object.geometry.computeBoundingBox();
      const bounds = object.geometry.boundingBox;
      if (!bounds) return;
      const extentX = Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x));
      const extentZ = Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z));
      for (let i = 0; i < object.count; i++) {
        object.getMatrixAt(i, matrix);
        matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
        const radius = Math.max(
          extentX * Math.abs(dummy.scale.x),
          extentZ * Math.abs(dummy.scale.z),
        );
        if (!this.isSafePropLocation(dummy.position.x, dummy.position.z, radius + 8.0)) {
          result[target]++;
        }
      }
    };
    auditLargeFormation('terrain-hills', 'mountainIntrusion');
    auditLargeFormation('mountain-rocks', 'rockIntrusion');
    iterate('icebergs', (position, scale) => {
      if (!this.isSafePropLocation(position.x, position.z, Math.max(scale.x, scale.z) + 8)) {
        result.icebergOnRoad++;
      }
    });
    iterate('ice-pressure-ridges', (position, scale) => {
      if (!this.isSafePropLocation(position.x, position.z, Math.max(scale.x, scale.z) + 3)) {
        result.icebergOnRoad++;
      }
    });
    iterate('acacia-trunks', (position) => {
      if (!this.isSafePropLocation(position.x, position.z, 5.6)) result.acaciaOnRoad++;
    });
    const propProbe = new THREE.Vector3();
    this.group.traverse((object) => {
      if (object.name === 'polar-research-station') {
        object.getWorldPosition(propProbe);
        if (!this.isSafePropLocation(propProbe.x, propProbe.z, 24)) result.researchOnRoad++;
      }
      if (object.name === 'pit-building') {
        object.getWorldPosition(propProbe);
        if (!this.isSafePropLocation(propProbe.x, propProbe.z, 24)) result.pitOnRoad++;
      }
    });
    iterate('support-pillars', (position, scale) => {
      const top = position.y + scale.y / 2;
      if (this.clearance.nearestLowerRoad(position.x, position.z, half + 3, top)) {
        result.supportOnLowerRoad++;
      }
    });
    iterate('bridge-side-piers', (position, scale) => {
      const top = position.y + scale.y / 2;
      if (this.clearance.nearestLowerRoad(position.x, position.z, half + 3, top)) {
        result.sidePierOnLowerRoad++;
      }
    });
    const portalProbe = new THREE.Vector3();
    this.group.traverse((object) => {
      if (object.name !== 'portal-frame') return;
      const beamBottomY = object.userData.beamBottomY as number;
      for (const child of object.children) {
        if (child.name !== 'portal-column') continue;
        child.getWorldPosition(portalProbe);
        if (!this.clearance.isClearBelow(portalProbe.x, portalProbe.z, 3.0, beamBottomY)) {
          result.portalColumnOnRoad++;
        }
      }
    });

    // Dense visual ray sample: no terrain surface may sit above any asphalt
    // sample across the full lap.
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const origin = new THREE.Vector3();
    const step = Math.max(2, Math.floor(this.path.count / Math.max(8, coverageSamples)));
    for (let i = 0; i < this.path.count; i += step) {
      const frame = this.path.frames[i]!;
      for (const lateral of [-half + 0.6, 0, half - 0.6]) {
        const p = frame.position.clone().addScaledVector(frame.right, lateral);
        const surfaceY = frame.position.y + lateral * Math.tan(frame.bank);
        origin.set(p.x, surfaceY + 35, p.z);
        raycaster.set(origin, down);
        raycaster.far = 80;
        const hit = raycaster.intersectObjects(this.terrainShoulders, false)[0];
        result.terrainRoadSamples++;
        if (hit && hit.point.y > surfaceY + 0.08) result.terrainOverRoadRays++;
      }
    }
    return result;
  }

  /** World-space minimap outline plus bounds. */
  getMinimapData(): { points: { x: number; z: number }[]; minX: number; maxX: number; minZ: number; maxZ: number } {
    const points = this.path.getOutline(220);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of points) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    return { points, minX, maxX, minZ, maxZ };
  }

  dispose(): void {
    this.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
        object.geometry.dispose();
      }
    });
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures) texture.dispose();
    this.group.clear();
  }
}
