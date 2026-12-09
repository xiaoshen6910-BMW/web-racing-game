import * as THREE from 'three';
import type {
  CarConfig,
  CarModelId,
  FlameColor,
  WheelStyle,
} from '../types/game';

export interface CarVisualState {
  speed: number;
  steer: number;
  drifting: boolean;
  nitroActive: boolean;
  boosting: boolean;
  throttle?: number;
  travelHeading?: number;
}

export interface CarMeshOptions {
  primaryColor?: string;
  accentColor?: string;
  ghost?: boolean;
  detail?: 'full' | 'simple';
  underglowColor?: string; // hex, or 'NONE'
  wheelStyle?: WheelStyle;
  flameColor?: FlameColor;
  policeLights?: boolean;
  headlights?: boolean;
  nightMode?: boolean;
  neonTrail?: boolean;
  widebodyKit?: boolean;
}

/* ------------------------------------------------------------------ */
/*  Shared procedural helpers                                          */
/* ------------------------------------------------------------------ */

function makeHeadlightBeamTexture(): THREE.CanvasTexture {
  const width = 128;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(width, height);
  const data = image.data;
  for (let y = 0; y < height; y++) {
    // v=1 at the texture bottom (near the lamp), v=0 at the far end.
    const along = 1 - y / (height - 1);
    for (let x = 0; x < width; x++) {
      const u = (x / (width - 1)) * 2 - 1;
      const edge = Math.max(0, 1 - Math.abs(u));
      const spread = 0.2 + (1 - along) * 0.8;
      const softEdge = Math.pow(Math.max(0, 1 - Math.abs(u) / spread), 1.25);
      // Bright core at the lamp, feathering to fully transparent at the tip.
      const alpha = Math.pow(along, 0.72) * softEdge * (0.62 + edge * 0.38);
      const index = (y * width + x) * 4;
      const mix = Math.pow(along, 0.7);
      data[index] = Math.round(120 + mix * 135);
      data[index + 1] = Math.round(196 + mix * 59);
      data[index + 2] = 255;
      data[index + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

function makeGroundLightTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  const data = image.data;
  for (let y = 0; y < size; y++) {
    const v = 1 - y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = (x / (size - 1)) * 2 - 1;
      const spread = 0.16 + (1 - v) * 0.78;
      const beam = Math.pow(Math.max(0, 1 - Math.abs(u) / spread), 0.7);
      // Keep enough energy through the middle of the cone so the far half of
      // the pool stays readable past the car in the chase camera.
      const fade = Math.pow(v, 0.38);
      const alpha = beam * fade;
      const index = (y * size + x) * 4;
      data[index] = 168;
      data[index + 1] = 232;
      data[index + 2] = 255;
      data[index + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

function makeHoneycombTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#050608';
  ctx.fillRect(0, 0, size, size);
  const radius = 15;
  const stepX = radius * 1.5;
  const stepY = Math.sqrt(3) * radius;
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(174,188,205,0.95)';
  for (let col = -1; col < size / stepX + 1; col++) {
    for (let row = -1; row < size / stepY + 1; row++) {
      const cx = col * stepX;
      const cy = row * stepY + (col % 2 === 0 ? 0 : stepY / 2);
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const angle = (Math.PI / 3) * k;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(5, 1.4);
  texture.anisotropy = 4;
  return texture;
}

function makeGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,0.95)');
  gradient.addColorStop(0.35, 'rgba(255,255,255,0.4)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/* ------------------------------------------------------------------ */
/*  Drift smoke particle pool (world space)                            */
/* ------------------------------------------------------------------ */

function makeSmokeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,0.5)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,0.28)');
  gradient.addColorStop(0.8, 'rgba(255,255,255,0.08)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

class DriftSmoke {
  readonly points: THREE.Points;
  readonly texture: THREE.CanvasTexture;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly positions: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly velocities: Float32Array;
  private readonly lives: Float32Array;
  private readonly maxLives: Float32Array;
  private readonly max: number;
  private cursor = 0;

  constructor(max = 320) {
    this.max = max;
    this.positions = new Float32Array(max * 3);
    this.sizes = new Float32Array(max);
    this.alphas = new Float32Array(max);
    this.velocities = new Float32Array(max * 3);
    this.lives = new Float32Array(max);
    this.maxLives = new Float32Array(max);
    this.texture = makeSmokeTexture();
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.texture },
        uColor: { value: new THREE.Color('#7ffcff') },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (430.0 / max(1.0, -mvPosition.z));
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          vec4 texel = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(uColor, texel.a * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  setColor(color: string): void {
    this.material.uniforms.uColor!.value.set(color).lerp(new THREE.Color('#ffffff'), 0.5);
  }

  emit(x: number, y: number, z: number, strength = 1): void {
    const index = this.cursor % this.max;
    this.cursor++;
    const i3 = index * 3;
    this.positions[i3] = x + (Math.random() - 0.5) * 0.35;
    this.positions[i3 + 1] = y + Math.random() * 0.12;
    this.positions[i3 + 2] = z + (Math.random() - 0.5) * 0.35;
    this.velocities[i3] = (Math.random() - 0.5) * 1.8;
    this.velocities[i3 + 1] = 0.8 + Math.random() * 1.4;
    this.velocities[i3 + 2] = (Math.random() - 0.5) * 1.8;
    const life = 0.85 + Math.random() * 0.7;
    this.lives[index] = life;
    this.maxLives[index] = life;
    this.sizes[index] = 1.35 + Math.random() * 1.0;
    this.alphas[index] = 0.75 * strength;
  }

  reset(): void {
    this.lives.fill(0);
    this.alphas.fill(0);
    this.cursor = 0;
    (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  update(dt: number): void {
    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    const sizeAttr = this.geometry.attributes.aSize as THREE.BufferAttribute;
    const alphaAttr = this.geometry.attributes.aAlpha as THREE.BufferAttribute;
    for (let i = 0; i < this.max; i++) {
      if (this.lives[i]! <= 0) continue;
      const i3 = i * 3;
      this.lives[i]! -= dt;
      if (this.lives[i]! <= 0) {
        this.alphas[i] = 0;
        continue;
      }
      this.positions[i3]! += this.velocities[i3]! * dt;
      this.positions[i3 + 1]! += this.velocities[i3 + 1]! * dt;
      this.positions[i3 + 2]! += this.velocities[i3 + 2]! * dt;
      this.velocities[i3]! *= 0.96;
      this.velocities[i3 + 1]! *= 0.98;
      this.velocities[i3 + 2]! *= 0.96;
      const t = this.lives[i]! / this.maxLives[i]!;
      this.alphas[i] = t * 0.68;
      this.sizes[i]! += dt * 3.2;
    }
    pos.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

/* ------------------------------------------------------------------ */
/*  Neon skid-mark ribbon pool                                         */
/* ------------------------------------------------------------------ */

class SkidTrail {
  readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly dummy = new THREE.Object3D();
  private readonly max: number;
  private cursor = 0;
  private visibleCount = 0;

  constructor(max = 520) {
    this.max = max;
    this.geometry = new THREE.PlaneGeometry(0.19, 1.7);
    this.geometry.rotateX(-Math.PI / 2);
    this.material = new THREE.MeshBasicMaterial({
      color: '#00f0ff',
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, max);
    this.mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 2;
  }

  setColor(color: string): void {
    this.material.color.set(color);
  }

  reset(): void {
    this.cursor = 0;
    this.visibleCount = 0;
    this.mesh.count = 0;
  }

  add(x: number, y: number, z: number, heading: number, pitch: number): void {
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(pitch, heading, 0, 'YXZ');
    this.dummy.scale.set(1, 1, 1);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(this.cursor % this.max, this.dummy.matrix);
    this.cursor++;
    this.visibleCount = Math.min(this.max, this.visibleCount + 1);
    this.mesh.count = this.visibleCount;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

interface Flame {
  outer: THREE.Mesh;
  middle: THREE.Mesh;
  inner: THREE.Mesh;
  tipZ: number;
  seed: number;
}

/* ------------------------------------------------------------------ */
/*  Nitro exhaust trail (world space)                                  */
/* ------------------------------------------------------------------ */

class NitroTrail {
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly texture: THREE.CanvasTexture;
  private readonly positions: Float32Array;
  private readonly velocities: Float32Array;
  private readonly lives: Float32Array;
  private readonly maxLives: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly colors: Float32Array;
  private readonly max = 240;
  private cursor = 0;

  constructor() {
    this.positions = new Float32Array(this.max * 3);
    this.velocities = new Float32Array(this.max * 3);
    this.lives = new Float32Array(this.max);
    this.maxLives = new Float32Array(this.max);
    this.sizes = new Float32Array(this.max);
    this.alphas = new Float32Array(this.max);
    this.colors = new Float32Array(this.max * 3);
    this.texture = makeGlowTexture();
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: this.texture } },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (520.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec4 texel = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(vColor, texel.a * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  emit(
    x: number,
    y: number,
    z: number,
    heading: number,
    strength: number,
    hot: boolean,
  ): void {
    const index = this.cursor % this.max;
    this.cursor++;
    const i3 = index * 3;
    this.positions[i3] = x + (Math.random() - 0.5) * 0.16;
    this.positions[i3 + 1] = y + (Math.random() - 0.5) * 0.12;
    this.positions[i3 + 2] = z + (Math.random() - 0.5) * 0.16;
    const speed = 5 + Math.random() * 8;
    this.velocities[i3] = -Math.sin(heading) * speed + (Math.random() - 0.5) * 2;
    this.velocities[i3 + 1] = (Math.random() - 0.35) * 1.4;
    this.velocities[i3 + 2] = -Math.cos(heading) * speed + (Math.random() - 0.5) * 2;
    const life = 0.26 + Math.random() * 0.32;
    this.lives[index] = life;
    this.maxLives[index] = life;
    this.sizes[index] = (0.24 + Math.random() * 0.34) * (0.7 + strength * 0.5);
    this.alphas[index] = 0.72;
    const color = hot
      ? new THREE.Color('#ff4fc8').lerp(new THREE.Color('#ffffff'), Math.random() * 0.35)
      : new THREE.Color('#45e7ff').lerp(new THREE.Color('#ffffff'), Math.random() * 0.25);
    this.colors[i3] = color.r;
    this.colors[i3 + 1] = color.g;
    this.colors[i3 + 2] = color.b;
  }

  reset(): void {
    this.lives.fill(0);
    this.alphas.fill(0);
    this.cursor = 0;
    (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  update(dt: number): void {
    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    const sizeAttr = this.geometry.attributes.aSize as THREE.BufferAttribute;
    const alphaAttr = this.geometry.attributes.aAlpha as THREE.BufferAttribute;
    const colorAttr = this.geometry.attributes.aColor as THREE.BufferAttribute;
    for (let i = 0; i < this.max; i++) {
      if (this.lives[i]! <= 0) continue;
      this.lives[i]! -= dt;
      if (this.lives[i]! <= 0) {
        this.alphas[i] = 0;
        continue;
      }
      const i3 = i * 3;
      this.positions[i3]! += this.velocities[i3]! * dt;
      this.positions[i3 + 1]! += this.velocities[i3 + 1]! * dt;
      this.positions[i3 + 2]! += this.velocities[i3 + 2]! * dt;
      this.velocities[i3]! *= 0.94;
      this.velocities[i3 + 1]! += 0.7 * dt;
      this.velocities[i3 + 2]! *= 0.94;
      const t = this.lives[i]! / this.maxLives[i]!;
      this.alphas[i] = t * 0.7;
      this.sizes[i]! += dt * 1.2;
    }
    pos.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

/* ------------------------------------------------------------------ */
/*  Seven distinct body profiles                                       */
/* ------------------------------------------------------------------ */

/**
 * Hand-authored proportions for each machine. `top` is the side silhouette
 * from the rear tip to the nose; the wheel cut-outs and lower body are derived
 * from the axle positions so the wide tyres always sit in a visible arch.
 */
interface ModelSpec {
  nose: number;
  tail: number;
  bodyWidth: number;
  trackWidth: number;
  frontAxle: number;
  rearAxle: number;
  top: [number, number][];
  smooth: boolean;
  roofBlack?: boolean;
  engineGlass?: boolean;
  sideblade?: boolean;
  sideIntakes?: 'twin' | 'single' | 'large';
  form?: 'wagon' | 'rally' | 'truck' | 'offroad' | 'buggy' | 'formula' | 'lmp' | 'hyper';
  rideHeight?: number;
  wheelRadius?: number;
  wheelWidth?: number;
  noWing?: boolean;
  wing:
    | 'supra'
    | 'nsx'
    | 'dtm'
    | 'duck'
    | 'active'
    | 'f40'
    | 'svj'
    | 'gtr'
    | 'rx7'
    | 'huayra'
    | 'jesko'
    | 'chiron'
    | 'f1'
    | 'lmp';
}

const MODEL_SPECS: Record<CarModelId, ModelSpec> = {
  'supra-98': {
    nose: 2.24,
    tail: -2.24,
    bodyWidth: 1.96,
    trackWidth: 0.94,
    frontAxle: 1.38,
    rearAxle: -1.38,
    smooth: true,
    wing: 'supra',
    top: [
      [-2.24, 0.98],
      [-1.95, 1.1],
      [-1.4, 1.2],
      [-0.8, 1.24],
      [-0.2, 1.2],
      [0.35, 1.08],
      [0.8, 0.98],
      [1.3, 0.9],
      [1.85, 0.8],
      [2.24, 0.57],
    ],
  },
  'nsx-r92': {
    nose: 2.28,
    tail: -2.25,
    bodyWidth: 1.82,
    trackWidth: 0.9,
    frontAxle: 1.4,
    rearAxle: -1.38,
    smooth: true,
    roofBlack: true,
    sideIntakes: 'single',
    wing: 'nsx',
    top: [
      [-2.25, 0.72],
      [-1.9, 0.82],
      [-1.4, 0.9],
      [-0.8, 1.02],
      [-0.15, 1.06],
      [0.35, 0.98],
      [0.8, 0.84],
      [1.4, 0.68],
      [2.0, 0.54],
      [2.28, 0.38],
    ],
  },
  'm3-gtr': {
    nose: 2.3,
    tail: -2.24,
    bodyWidth: 1.86,
    trackWidth: 0.91,
    frontAxle: 1.42,
    rearAxle: -1.36,
    smooth: false,
    wing: 'dtm',
    top: [
      [-2.24, 0.9],
      [-1.9, 0.98],
      [-1.5, 1.0],
      [-1.0, 1.16],
      [-0.4, 1.25],
      [0.15, 1.24],
      [0.5, 1.18],
      [0.9, 1.02],
      [1.4, 0.94],
      [1.9, 0.86],
      [2.3, 0.64],
    ],
  },
  'r8-v10': {
    nose: 2.3,
    tail: -2.24,
    bodyWidth: 1.86,
    trackWidth: 0.92,
    frontAxle: 1.4,
    rearAxle: -1.38,
    smooth: true,
    engineGlass: true,
    sideblade: true,
    wing: 'duck',
    top: [
      [-2.24, 0.76],
      [-1.9, 0.86],
      [-1.3, 0.98],
      [-0.7, 1.05],
      [-0.1, 1.08],
      [0.4, 1.0],
      [0.85, 0.86],
      [1.4, 0.72],
      [2.0, 0.58],
      [2.3, 0.4],
    ],
  },
  'amg-gt': {
    nose: 2.45,
    tail: -2.1,
    bodyWidth: 1.9,
    trackWidth: 0.94,
    frontAxle: 1.46,
    rearAxle: -1.25,
    smooth: true,
    wing: 'active',
    top: [
      [-2.1, 0.82],
      [-1.7, 0.94],
      [-1.3, 1.03],
      [-0.9, 1.08],
      [-0.4, 1.08],
      [0.1, 1.0],
      [0.6, 0.9],
      [1.2, 0.85],
      [1.8, 0.82],
      [2.28, 0.7],
      [2.45, 0.45],
    ],
  },
  'f40-scuderia': {
    nose: 2.2,
    tail: -2.28,
    bodyWidth: 1.9,
    trackWidth: 0.95,
    frontAxle: 1.3,
    rearAxle: -1.4,
    smooth: false,
    sideIntakes: 'twin',
    wing: 'f40',
    top: [
      [-2.28, 0.82],
      [-1.9, 0.9],
      [-1.4, 0.98],
      [-0.9, 1.04],
      [-0.35, 1.08],
      [0.1, 1.04],
      [0.5, 0.94],
      [1.0, 0.78],
      [1.6, 0.66],
      [2.0, 0.54],
      [2.2, 0.36],
    ],
  },
  'svj-bull': {
    nose: 2.34,
    tail: -2.3,
    bodyWidth: 1.98,
    trackWidth: 0.98,
    frontAxle: 1.4,
    rearAxle: -1.4,
    smooth: false,
    engineGlass: true,
    sideIntakes: 'large',
    wing: 'svj',
    top: [
      [-2.3, 0.76],
      [-1.9, 0.84],
      [-1.4, 0.92],
      [-0.85, 0.99],
      [-0.3, 1.0],
      [0.2, 0.96],
      [0.6, 0.85],
      [1.1, 0.7],
      [1.7, 0.56],
      [2.1, 0.44],
      [2.34, 0.28],
    ],
  },
  'gtr-r34': {
    nose: 2.32,
    tail: -2.28,
    bodyWidth: 2.0,
    trackWidth: 0.98,
    frontAxle: 1.42,
    rearAxle: -1.38,
    smooth: false,
    roofBlack: true,
    sideIntakes: 'single',
    wing: 'gtr',
    top: [
      [-2.28, 0.92],
      [-1.95, 1.02],
      [-1.4, 1.04],
      [-0.8, 1.22],
      [-0.2, 1.3],
      [0.3, 1.27],
      [0.7, 1.12],
      [1.2, 1.02],
      [1.9, 0.88],
      [2.32, 0.62],
    ],
  },
  'rx7-fd': {
    nose: 2.26,
    tail: -2.2,
    bodyWidth: 1.86,
    trackWidth: 0.92,
    frontAxle: 1.38,
    rearAxle: -1.34,
    smooth: true,
    roofBlack: true,
    wing: 'rx7',
    top: [
      [-2.2, 0.64],
      [-1.8, 0.78],
      [-1.2, 0.88],
      [-0.5, 0.95],
      [0.1, 1.0],
      [0.5, 0.92],
      [1.0, 0.78],
      [1.6, 0.64],
      [2.26, 0.4],
    ],
  },
  'huayra-bc': {
    nose: 2.4,
    tail: -2.28,
    bodyWidth: 2.0,
    trackWidth: 0.98,
    frontAxle: 1.46,
    rearAxle: -1.4,
    smooth: true,
    engineGlass: true,
    sideIntakes: 'large',
    wing: 'huayra',
    top: [
      [-2.28, 0.8],
      [-1.9, 0.92],
      [-1.3, 1.02],
      [-0.7, 1.08],
      [-0.1, 1.1],
      [0.5, 1.0],
      [1.0, 0.84],
      [1.6, 0.7],
      [2.4, 0.42],
    ],
  },
  'jesko-abs': {
    nose: 2.5,
    tail: -2.4,
    bodyWidth: 2.04,
    trackWidth: 1.0,
    frontAxle: 1.52,
    rearAxle: -1.45,
    smooth: true,
    roofBlack: true,
    sideIntakes: 'large',
    wing: 'jesko',
    top: [
      [-2.4, 0.72],
      [-2.0, 0.85],
      [-1.45, 0.98],
      [-0.85, 1.06],
      [-0.25, 1.1],
      [0.35, 1.02],
      [0.9, 0.86],
      [1.5, 0.7],
      [2.0, 0.54],
      [2.5, 0.36],
    ],
  },
  'chiron-ss': {
    nose: 2.4,
    tail: -2.32,
    bodyWidth: 2.08,
    trackWidth: 1.02,
    frontAxle: 1.46,
    rearAxle: -1.4,
    smooth: true,
    engineGlass: true,
    sideIntakes: 'large',
    wing: 'chiron',
    top: [
      [-2.32, 0.78],
      [-1.9, 0.88],
      [-1.35, 0.98],
      [-0.75, 1.08],
      [-0.1, 1.12],
      [0.45, 1.05],
      [1.0, 0.9],
      [1.6, 0.76],
      [2.0, 0.6],
      [2.4, 0.4],
    ],
  },
  'rs6-avant': {
    nose: 2.42,
    tail: -2.52,
    bodyWidth: 1.96,
    trackWidth: 0.95,
    frontAxle: 1.5,
    rearAxle: -1.45,
    smooth: true,
    form: 'wagon',
    wing: 'duck',
    top: [
      [-2.52, 0.92],
      [-2.1, 1.06],
      [-1.45, 1.14],
      [-0.7, 1.17],
      [0.0, 1.16],
      [0.55, 1.08],
      [1.05, 0.96],
      [1.6, 0.84],
      [2.0, 0.7],
      [2.42, 0.44],
    ],
  },
  'wrx-rally': {
    nose: 2.32,
    tail: -2.25,
    bodyWidth: 1.94,
    trackWidth: 0.98,
    frontAxle: 1.4,
    rearAxle: -1.36,
    smooth: false,
    form: 'rally',
    wheelRadius: 0.4,
    wheelWidth: 0.4,
    sideIntakes: 'single',
    wing: 'dtm',
    top: [
      [-2.25, 0.86],
      [-1.9, 0.96],
      [-1.35, 1.05],
      [-0.75, 1.22],
      [-0.15, 1.24],
      [0.35, 1.16],
      [0.85, 1.02],
      [1.4, 0.92],
      [1.9, 0.82],
      [2.32, 0.56],
    ],
  },
  'baja-truck': {
    nose: 2.5,
    tail: -2.55,
    bodyWidth: 2.08,
    trackWidth: 1.06,
    frontAxle: 1.55,
    rearAxle: -1.5,
    smooth: false,
    form: 'truck',
    rideHeight: 0.24,
    wheelRadius: 0.53,
    wheelWidth: 0.5,
    wing: 'svj',
    top: [
      [-2.55, 1.02],
      [-2.1, 1.02],
      [-1.4, 1.08],
      [-0.8, 1.28],
      [-0.2, 1.3],
      [0.4, 1.18],
      [0.95, 1.02],
      [1.5, 0.96],
      [2.0, 0.88],
      [2.5, 0.64],
    ],
  },
  'g63-offroad': {
    nose: 2.38,
    tail: -2.42,
    bodyWidth: 2.08,
    trackWidth: 1.04,
    frontAxle: 1.5,
    rearAxle: -1.46,
    smooth: false,
    roofBlack: false,
    form: 'offroad',
    rideHeight: 0.26,
    wheelRadius: 0.52,
    wheelWidth: 0.48,
    noWing: true,
    wing: 'active',
    top: [
      [-2.42, 1.1],
      [-2.1, 1.2],
      [-1.4, 1.24],
      [-0.65, 1.3],
      [0.0, 1.3],
      [0.65, 1.28],
      [1.1, 1.14],
      [1.55, 1.05],
      [2.05, 0.95],
      [2.38, 0.74],
    ],
  },
  'dakar-buggy': {
    nose: 2.32,
    tail: -2.2,
    bodyWidth: 1.9,
    trackWidth: 1.12,
    frontAxle: 1.52,
    rearAxle: -1.45,
    smooth: false,
    form: 'buggy',
    rideHeight: 0.3,
    wheelRadius: 0.55,
    wheelWidth: 0.5,
    wing: 'svj',
    top: [
      [-2.2, 0.8],
      [-1.65, 0.86],
      [-1.0, 0.95],
      [-0.3, 1.1],
      [0.2, 1.12],
      [0.75, 0.96],
      [1.3, 0.75],
      [1.85, 0.62],
      [2.32, 0.46],
    ],
  },
  'f1-veloce': {
    nose: 2.72,
    tail: -2.45,
    bodyWidth: 0.82,
    trackWidth: 1.1,
    frontAxle: 1.6,
    rearAxle: -1.48,
    smooth: true,
    roofBlack: true,
    form: 'formula',
    wheelRadius: 0.46,
    wheelWidth: 0.42,
    wing: 'f1',
    top: [
      [-2.45, 0.55],
      [-1.8, 0.58],
      [-1.0, 0.64],
      [-0.35, 0.76],
      [0.15, 0.82],
      [0.6, 0.72],
      [1.2, 0.58],
      [1.8, 0.48],
      [2.25, 0.4],
      [2.72, 0.3],
    ],
  },
  'f1-legend': {
    nose: 2.55,
    tail: -2.35,
    bodyWidth: 0.76,
    trackWidth: 1.06,
    frontAxle: 1.52,
    rearAxle: -1.42,
    smooth: false,
    form: 'formula',
    wheelRadius: 0.43,
    wheelWidth: 0.38,
    wing: 'f1',
    top: [
      [-2.35, 0.52],
      [-1.75, 0.54],
      [-1.05, 0.6],
      [-0.4, 0.7],
      [0.05, 0.76],
      [0.55, 0.66],
      [1.15, 0.52],
      [1.7, 0.44],
      [2.1, 0.36],
      [2.55, 0.26],
    ],
  },
  'apex-lmp': {
    nose: 2.58,
    tail: -2.5,
    bodyWidth: 1.14,
    trackWidth: 1.02,
    frontAxle: 1.55,
    rearAxle: -1.5,
    smooth: true,
    engineGlass: true,
    form: 'lmp',
    wheelRadius: 0.4,
    wheelWidth: 0.38,
    wing: 'lmp',
    top: [
      [-2.5, 0.55],
      [-2.0, 0.62],
      [-1.35, 0.72],
      [-0.7, 0.84],
      [-0.1, 0.9],
      [0.5, 0.82],
      [1.1, 0.7],
      [1.7, 0.58],
      [2.2, 0.46],
      [2.58, 0.3],
    ],
  },
  'valkyrie-amr': {
    nose: 2.55,
    tail: -2.4,
    bodyWidth: 2.0,
    trackWidth: 1.0,
    frontAxle: 1.5,
    rearAxle: -1.44,
    smooth: true,
    engineGlass: true,
    form: 'hyper',
    wheelRadius: 0.4,
    wheelWidth: 0.39,
    sideIntakes: 'large',
    wing: 'svj',
    top: [
      [-2.4, 0.72],
      [-1.95, 0.84],
      [-1.3, 0.95],
      [-0.72, 1.03],
      [-0.12, 1.07],
      [0.45, 1.0],
      [1.0, 0.85],
      [1.55, 0.72],
      [2.0, 0.6],
      [2.55, 0.36],
    ],
  },
};

function sampleTopProfile(top: [number, number][], z: number): number {
  const first = top[0]!;
  const last = top[top.length - 1]!;
  if (z <= first[0]) return first[1];
  if (z >= last[0]) return last[1];
  let i = 0;
  while (i < top.length - 2 && z > top[i + 1]![0]) i++;
  const p0 = top[Math.max(0, i - 1)]!;
  const p1 = top[i]!;
  const p2 = top[i + 1]!;
  const p3 = top[Math.min(top.length - 1, i + 2)]!;
  const t = (z - p1[0]) / Math.max(1e-5, p2[0] - p1[0]);
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
  );
}

/**
 * 12-station lofted body. The old ExtrudeGeometry gave square shoulders and a
 * flat side wall; these rings instead model a low nose, flared wheel arches,
 * tumblehome and a tapered fastback roof with one continuous smooth surface.
 */
function makeLoftedBodyGeometry(spec: ModelSpec): THREE.BufferGeometry {
  const sectionTs = [0, 0.055, 0.14, 0.25, 0.36, 0.47, 0.58, 0.68, 0.77, 0.85, 0.93, 1];
  const baseHalf = spec.bodyWidth / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ringSize = 16;

  const buildRing = (t: number): { z: number; points: [number, number][] } => {
    const z = THREE.MathUtils.lerp(spec.tail, spec.nose, t);
    const endScale = 0.8 + 0.2 * Math.pow(Math.sin(Math.PI * t), 0.45);
    const frontBulge = 0.095 * Math.exp(-Math.pow((z - spec.frontAxle) / 0.56, 2));
    const rearBulge = 0.115 * Math.exp(-Math.pow((z - spec.rearAxle) / 0.62, 2));
    const maxHalf = baseHalf * endScale * 1.02 + frontBulge + rearBulge;
    const topY = Math.max(0.38, sampleTopProfile(spec.top, z) + 0.006);
    const bottomY = 0.19 + 0.035 * (1 - Math.pow(Math.sin(Math.PI * t), 0.5));
    const cabin =
      THREE.MathUtils.smoothstep(z, -1.5, -0.9) *
      (1 - THREE.MathUtils.smoothstep(z, 0.45, 1.05));
    const beltY = bottomY + (topY - bottomY) * 0.58;
    const shoulderY = topY - 0.15;
    const roofEdgeY = topY - 0.055;

    const halfPoints: [number, number][] = [
      [0, bottomY],
      [maxHalf * 0.44, bottomY + 0.004],
      [maxHalf * 0.78, bottomY + 0.04],
      [maxHalf * (0.93 - 0.02 * cabin), bottomY + 0.17],
      [maxHalf * (0.94 - 0.02 * cabin), beltY],
      [maxHalf * (0.79 - 0.07 * cabin), shoulderY],
      [maxHalf * (0.58 - 0.18 * cabin), roofEdgeY],
      [maxHalf * (0.38 - 0.15 * cabin), topY - 0.018],
      [0, topY],
    ];
    const mirrored: [number, number][] = [];
    for (let i = halfPoints.length - 2; i > 0; i--) {
      const point = halfPoints[i]!;
      mirrored.push([-point[0], point[1]]);
    }
    return { z, points: [...halfPoints, ...mirrored] };
  };

  for (let i = 0; i < sectionTs.length; i++) {
    const { z, points } = buildRing(sectionTs[i]!);
    for (let j = 0; j < points.length; j++) {
      const [x, y] = points[j]!;
      positions.push(x, y, z);
      uvs.push(j / (points.length - 1), i / (sectionTs.length - 1));
    }
  }

  for (let i = 0; i < sectionTs.length - 1; i++) {
    const current = i * ringSize;
    const next = (i + 1) * ringSize;
    for (let j = 0; j < ringSize; j++) {
      const jn = (j + 1) % ringSize;
      const a = current + j;
      const b = current + jn;
      const c = next + jn;
      const d = next + j;
      indices.push(a, b, c, a, c, d);
    }
  }

  const tailCenter = positions.length / 3;
  const tailRing = buildRing(0);
  const tailMidY = (tailRing.points[0]![1] + tailRing.points[8]![1]) / 2;
  positions.push(0, tailMidY, spec.tail);
  uvs.push(0.5, 0);
  for (let j = 0; j < ringSize; j++) {
    const jn = (j + 1) % ringSize;
    indices.push(tailCenter, jn, j);
  }

  const noseCenter = positions.length / 3;
  const noseRing = buildRing(1);
  const noseMidY = (noseRing.points[0]![1] + noseRing.points[8]![1]) / 2;
  positions.push(0, noseMidY, spec.nose);
  uvs.push(0.5, 1);
  const noseStart = (sectionTs.length - 1) * ringSize;
  for (let j = 0; j < ringSize; j++) {
    const jn = (j + 1) % ringSize;
    indices.push(noseCenter, noseStart + j, noseStart + jn);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Upper glass canopy: windscreen, roof and rear screen lofted as one smooth
 * dark shell over the body, with narrow sills for the side glazing.
 */
function makeCanopyGeometry(spec: ModelSpec, roofY: number): THREE.BufferGeometry {
  const baseHalf = spec.bodyWidth / 2;
  const stations = [-1.55, -1.18, -0.78, -0.32, 0.1, 0.42, 0.7];
  const topFactors = [0.83, 0.96, 1, 1, 1, 1, 0.92];
  const sillFactors = [0.61, 0.65, 0.67, 0.68, 0.68, 0.68, 0.76];
  const widths = [0.86, 0.93, 0.97, 0.98, 0.97, 0.92, 0.72];
  const roofWidths = [0.34, 0.41, 0.45, 0.45, 0.44, 0.39, 0.28];
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ringSize = 7;

  for (let i = 0; i < stations.length; i++) {
    const z = stations[i]!;
    const topY = roofY * topFactors[i]! + 0.016;
    const sillY = roofY * sillFactors[i]!;
    const sillHalf = baseHalf * widths[i]! + 0.012;
    const roofHalf = baseHalf * roofWidths[i]!;
    const points: [number, number][] = [
      [-sillHalf, sillY],
      [-sillHalf * 0.97, sillY + 0.035],
      [-roofHalf, topY - 0.004],
      [0, topY + 0.012],
      [roofHalf, topY - 0.004],
      [sillHalf * 0.97, sillY + 0.035],
      [sillHalf, sillY],
    ];
    for (let j = 0; j < ringSize; j++) {
      positions.push(points[j]![0], points[j]![1], z);
      uvs.push(j / (ringSize - 1), i / (stations.length - 1));
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    const current = i * ringSize;
    const next = (i + 1) * ringSize;
    for (let j = 0; j < ringSize - 1; j++) {
      const a = current + j;
      const b = current + j + 1;
      const c = next + j + 1;
      const d = next + j;
      indices.push(a, d, c, a, c, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeQuad(
  corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3],
): THREE.BufferGeometry {
  const [a, b, c, d] = corners;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        a.x, a.y, a.z,
        b.x, b.y, b.z,
        c.x, c.y, c.z,
        a.x, a.y, a.z,
        c.x, c.y, c.z,
        d.x, d.y, d.z,
      ],
      3,
    ),
  );
  geometry.computeVertexNormals();
  return geometry;
}

/* ------------------------------------------------------------------ */
/*  Procedural supercar                                                */
/* ------------------------------------------------------------------ */

export class CarMesh {
  readonly group = new THREE.Group();
  readonly bodyGroup = new THREE.Group();
  readonly effectsRoot = new THREE.Group();
  readonly config: CarConfig;
  readonly exhaustTips: THREE.Vector3[] = [];

  private readonly frontWheels: THREE.Group[] = [];
  private readonly wheelSpins: THREE.Group[] = [];
  private readonly rearWheels: { x: number; z: number }[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly ghost: boolean;
  private readonly detail: 'full' | 'simple';
  private readonly wheelStyle: WheelStyle;
  private readonly flameColor: FlameColor;
  private readonly neonTrailEquipped: boolean;
  private readonly widebodyKit: boolean;
  private readonly underglowColor: string;
  private readonly policeLights: boolean;
  private readonly headlights: boolean;
  private nightMode: boolean;
  private policeRedMaterial: THREE.MeshBasicMaterial | null = null;
  private policeBlueMaterial: THREE.MeshBasicMaterial | null = null;
  private headlightGroup: THREE.Group | null = null;
  private groundLight: THREE.Mesh | null = null;
  private underglowPlate: THREE.Mesh | null = null;
  private underglowBoost = 1;
  private tailMaterial: THREE.MeshBasicMaterial | null = null;
  private tailCoreMaterial: THREE.MeshBasicMaterial | null = null;
  private tailGlowMaterial: THREE.MeshBasicMaterial | null = null;
  private tailGlowMesh: THREE.Mesh | null = null;

  private bodyMaterial!: THREE.MeshPhysicalMaterial;
  private accentMaterial!: THREE.MeshBasicMaterial;
  private underglowMaterial!: THREE.MeshBasicMaterial;
  private flameOuterMaterial!: THREE.MeshBasicMaterial;
  private flameMidMaterial!: THREE.MeshBasicMaterial;
  private flameInnerMaterial!: THREE.MeshBasicMaterial;
  private flameGlowMaterial!: THREE.SpriteMaterial;
  private glowTexture!: THREE.CanvasTexture;

  private readonly flames: Flame[] = [];
  private readonly flameGlows: THREE.Sprite[] = [];
  private readonly neonTrailMeshes: THREE.Mesh[] = [];
  private readonly neonTrailMaterials: THREE.MeshBasicMaterial[] = [];
  private wheelRadius = 0.37;
  private wheelWidth = 0.34;
  private trackWidth = 0.88;
  private bodyHalfWidth = 0.9;
  private front = 2.225;
  private rear = -2.225;
  private style: CarModelId = 'supra-98';

  private smoke: DriftSmoke | null = null;
  private skid: SkidTrail | null = null;
  private nitroTrail: NitroTrail | null = null;
  private smokeAccumulator = 0;
  private skidAccumulator = 0;
  private trailAccumulator = 0;
  private effectTime = 0;
  private spin = 0;
  private lean = 0;

  constructor(config: CarConfig, options: CarMeshOptions = {}) {
    this.config = config;
    this.ghost = options.ghost ?? false;
    this.detail = options.detail ?? (this.ghost ? 'simple' : 'full');
    this.wheelStyle = options.wheelStyle ?? 'MULTI_SPOKE';
    this.flameColor = options.flameColor ?? 'CYAN_BLUE';
    this.neonTrailEquipped = options.neonTrail ?? false;
    this.widebodyKit = options.widebodyKit ?? false;
    this.underglowColor =
      options.underglowColor ?? options.accentColor ?? config.accentColor;
    this.policeLights = options.policeLights ?? false;
    this.headlights = options.headlights ?? false;
    this.nightMode = options.nightMode ?? false;
    this.group.rotation.order = 'YXZ';
    this.group.add(this.bodyGroup);
    this.build(
      options.primaryColor ?? config.primaryColor,
      options.accentColor ?? config.accentColor,
    );
    if (this.neonTrailEquipped) this.buildNeonTrail(options.accentColor ?? config.accentColor);
    if (!this.ghost) {
      this.smoke = new DriftSmoke();
      this.skid = new SkidTrail();
      this.effectsRoot.add(this.smoke.points, this.skid.mesh);
      this.smoke.setColor(options.accentColor ?? config.accentColor);
      this.skid.setColor(options.accentColor ?? config.accentColor);
      if (this.detail === 'full') {
        this.nitroTrail = new NitroTrail();
        this.effectsRoot.add(this.nitroTrail.points);
      }
    }
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
      }
    });
    if (this.ghost) this.applyGhostLook();
  }

  private track<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  private material<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  private addBox(
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    parent: THREE.Object3D = this.bodyGroup,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(width, height, depth)), material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private build(primaryColor: string, accentColor: string): void {
    const spec = MODEL_SPECS[this.config.model] ?? MODEL_SPECS['supra-98'];
    const bodyWidth = spec.bodyWidth;
    this.style = this.config.model;
    this.wheelRadius = spec.wheelRadius ?? 0.37;
    this.wheelWidth = spec.wheelWidth ?? 0.34;
    this.bodyGroup.position.y = spec.rideHeight ?? 0;
    this.front = spec.nose;
    this.rear = spec.tail;
    this.bodyHalfWidth = bodyWidth / 2 + 0.06;
    this.trackWidth = spec.trackWidth + 0.03;

    const bodyMat = this.material(
      new THREE.MeshPhysicalMaterial({
        color: primaryColor,
        metalness: 0.72,
        roughness: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.35,
        emissive: primaryColor,
        emissiveIntensity: 0.05,
      }),
    );
    this.bodyMaterial = bodyMat;

    const carbonMat = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#080a0f',
        metalness: 0.82,
        roughness: 0.28,
        clearcoat: 0.65,
        clearcoatRoughness: 0.22,
        envMapIntensity: 1.35,
      }),
    );
    const glassMat = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#03070b',
        metalness: 0.28,
        roughness: 0.055,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        envMapIntensity: 2.25,
        side: THREE.DoubleSide,
      }),
    );
    const accentMat = this.material(
      new THREE.MeshBasicMaterial({ color: accentColor, toneMapped: false }),
    );
    this.accentMaterial = accentMat;
    const headlightMat = this.material(
      new THREE.MeshBasicMaterial({ color: '#eaffff', toneMapped: false }),
    );
    // Legacy model-specific light bars are kept as invisible placeholders so
    // the shared signature geometry still builds around clean universal LEDs.
    const legacyLightMat = this.material(
      new THREE.MeshBasicMaterial({
        color: '#000000',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const tailMat = this.material(
      new THREE.MeshBasicMaterial({ color: '#ff1e56', toneMapped: false }),
    );
    this.tailMaterial = tailMat;
    const tailCoreMat = this.material(
      new THREE.MeshBasicMaterial({ color: '#ffe6ef', toneMapped: false }),
    );
    this.tailCoreMaterial = tailCoreMat;
    const rimMat = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#d8e6f5',
        metalness: 1,
        roughness: 0.22,
        clearcoat: 0.7,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.8,
        emissive: '#263649',
        emissiveIntensity: 0.35,
      }),
    );
    const tireMat = this.material(
      new THREE.MeshStandardMaterial({ color: '#05060a', roughness: 0.92, metalness: 0.05 }),
    );
    const caliperMat = this.material(
      new THREE.MeshStandardMaterial({
        color: '#e11d2e',
        metalness: 0.45,
        roughness: 0.32,
        emissive: '#4a0008',
        emissiveIntensity: 0.55,
      }),
    );
    const discMat = this.material(
      new THREE.MeshStandardMaterial({ color: '#69727f', metalness: 0.92, roughness: 0.42 }),
    );

    const glowTexture = makeGlowTexture();
    this.glowTexture = glowTexture;
    this.textures.push(glowTexture);

    // ---- 12-station lofted body ---------------------------------
    const bodyGeometry = this.track(makeLoftedBodyGeometry(spec));
    const body = new THREE.Mesh(bodyGeometry, bodyMat);
    this.bodyGroup.add(body);

    const halfWidth = this.bodyHalfWidth;
    const front = this.front;
    const tail = this.rear;

    const roofY = Math.max(...spec.top.map(([, y]) => y));

    // ---- Aero: splitter, skirts, diffuser ------------------------
    const splitterWidth = Math.min(bodyWidth + 0.08, 2.1);
    const splitter = this.addBox(splitterWidth, 0.055, 0.5, 0, 0.19, front - 0.26, carbonMat);
    splitter.rotation.x = spec.smooth ? -0.04 : -0.075;
    for (const side of [-1, 1]) {
      const canard = this.addBox(0.24, 0.028, 0.32, side * 0.82, 0.27, front - 0.42, carbonMat);
      canard.rotation.z = side * 0.08;
      this.addBox(0.12, 0.09, 2.5, side * (halfWidth + 0.035), 0.23, -0.06, carbonMat);
    }
    this.addBox(1.72, 0.07, 0.48, 0, 0.22, tail + 0.18, carbonMat);
    for (let i = 0; i < 4; i++) {
      const x = -0.62 + i * 0.41;
      this.addBox(0.035, 0.16, 0.4, x, 0.14, tail + 0.2, carbonMat);
    }

    // ---- Lofted glass canopy + A/B/C pillars ---------------------
    if (spec.form !== 'formula' && spec.form !== 'buggy') {
      this.buildCanopy(spec, roofY, glassMat, carbonMat);
    }

    // ---- Wipers + bonnet louvres --------------------------------
    if (this.detail === 'full' && spec.form !== 'formula' && spec.form !== 'buggy') {
      if (this.style === 'jesko-abs') {
        const wiper = this.addBox(0.04, 0.02, 0.98, 0, roofY * 0.82, 0.4, carbonMat);
        wiper.rotation.z = 0.2;
      } else {
        for (const side of [-1, 1]) {
          const wiper = this.addBox(
            0.038,
            0.018,
            0.48,
            side * 0.3,
            roofY * 0.815,
            0.68,
            carbonMat,
          );
          wiper.rotation.z = side * 0.22;
        }
      }
      if (spec.engineGlass) {
        for (let i = 0; i < 4; i++) {
          this.addBox(
            halfWidth * 1.15,
            0.02,
            0.045,
            0,
            roofY * 0.84,
            tail + 0.62 + i * 0.16,
            carbonMat,
          );
        }
      }
    }

    // ---- Lights --------------------------------------------------
    for (const side of [-1, 1] as const) {
      this.addBox(0.58, 0.075, 0.055, side * 0.54, 0.585, front - 0.18, carbonMat);
      // One crisp L-shaped LED per side: horizontal bar plus a short vertical
      // outer upturn. No overlapping signature strips.
      const horizontal = this.addBox(
        0.46,
        0.024,
        0.03,
        side * 0.55,
        0.585,
        front - 0.105,
        headlightMat,
      );
      horizontal.rotation.y = side * 0.08;
      const vertical = this.addBox(
        0.028,
        0.095,
        0.03,
        side * 0.765,
        0.635,
        front - 0.105,
        headlightMat,
      );
      vertical.rotation.y = side * 0.08;
      const glowMat = this.material(
        new THREE.MeshBasicMaterial({
          map: glowTexture,
          color: '#c9ffff',
          transparent: true,
          opacity: 0.28,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      const glow = new THREE.Mesh(this.track(new THREE.PlaneGeometry(0.7, 0.22)), glowMat);
      glow.position.set(side * 0.55, 0.6, front - 0.1);
      this.bodyGroup.add(glow);
    }

    // ---- Black honeycomb grille ---------------------------------
    const honeycombTexture = makeHoneycombTexture();
    this.textures.push(honeycombTexture);
    const grilleMaterial = this.material(
      new THREE.MeshBasicMaterial({
        map: honeycombTexture,
        color: '#7e8995',
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    );
    this.addBox(1.3, 0.23, 0.04, 0, 0.355, front + 0.002, carbonMat);
    const grille = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(1.18, 0.18)),
      grilleMaterial,
    );
    grille.position.set(0, 0.355, front + 0.025);
    this.bodyGroup.add(grille);

    this.buildFrontSignature(front, carbonMat, accentMat, legacyLightMat, bodyMat);

    this.addBox(1.82, 0.11, 0.06, 0, 0.73, tail + 0.02, carbonMat);
    this.addBox(1.72, 0.04, 0.03, 0, 0.735, tail - 0.015, tailMat);
    this.addBox(1.55, 0.013, 0.02, 0, 0.735, tail - 0.035, tailCoreMat);
    this.buildTailSignature(tail, carbonMat, accentMat, tailMat, tailCoreMat);
    this.buildSideSignature(halfWidth, roofY, carbonMat, accentMat, glassMat);
    const tailGlowMat = this.material(
      new THREE.MeshBasicMaterial({
        map: glowTexture,
        color: '#ff2a85',
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    );
    this.tailGlowMaterial = tailGlowMat;
    const tailGlow = new THREE.Mesh(this.track(new THREE.PlaneGeometry(2.6, 0.55)), tailGlowMat);
    tailGlow.position.set(0, 0.72, tail - 0.1);
    tailGlow.rotation.y = Math.PI;
    this.tailGlowMesh = tailGlow;
    this.bodyGroup.add(tailGlow);

    // ---- Exhausts ------------------------------------------------
    if (this.style === 'huayra-bc') {
      for (let i = 0; i < 4; i++) {
        const x = -0.24 + i * 0.16;
        const exhaust = new THREE.Mesh(
          this.track(new THREE.CylinderGeometry(0.045, 0.055, 0.26, 10)),
          carbonMat,
        );
        exhaust.rotation.x = Math.PI / 2;
        exhaust.position.set(x, 0.39, tail + 0.02);
        this.bodyGroup.add(exhaust);
        const tip = new THREE.Mesh(this.track(new THREE.CircleGeometry(0.038, 10)), accentMat);
        tip.position.set(x, 0.39, tail - 0.13);
        tip.rotation.y = Math.PI;
        this.bodyGroup.add(tip);
        this.exhaustTips.push(new THREE.Vector3(x, 0.39, tail - 0.15));
      }
    } else if (this.style === 'svj-bull') {
      const exhaust = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.16, 0.19, 0.3, 6)),
        carbonMat,
      );
      exhaust.rotation.x = Math.PI / 2;
      exhaust.position.set(0, 0.42, tail + 0.02);
      this.bodyGroup.add(exhaust);
      const tip = new THREE.Mesh(this.track(new THREE.CircleGeometry(0.14, 6)), accentMat);
      tip.position.set(0, 0.42, tail - 0.15);
      tip.rotation.y = Math.PI;
      this.bodyGroup.add(tip);
      this.exhaustTips.push(new THREE.Vector3(0, 0.42, tail - 0.17));
    } else {
      for (const side of [-1, 1]) {
        const exhaust = new THREE.Mesh(
          this.track(new THREE.CylinderGeometry(0.085, 0.105, 0.26, 12)),
          carbonMat,
        );
        exhaust.rotation.x = Math.PI / 2;
        exhaust.position.set(side * 0.34, 0.35, tail + 0.02);
        this.bodyGroup.add(exhaust);
        const tip = new THREE.Mesh(this.track(new THREE.CircleGeometry(0.072, 12)), accentMat);
        tip.position.set(side * 0.34, 0.35, tail - 0.13);
        tip.rotation.y = Math.PI;
        this.bodyGroup.add(tip);
        this.exhaustTips.push(new THREE.Vector3(side * 0.34, 0.35, tail - 0.15));
      }
    }

    // ---- Model-specific rear wing --------------------------------
    if (!spec.noWing) this.buildWing(spec, bodyWidth, carbonMat, accentMat);

    // ---- Mirrors -------------------------------------------------
    if (this.detail === 'full') {
      for (const side of [-1, 1]) {
        this.addBox(0.04, 0.04, 0.2, side * (halfWidth + 0.02), 0.93, 0.34, carbonMat);
        this.addBox(0.18, 0.09, 0.13, side * (halfWidth + 0.11), 0.96, 0.36, bodyMat);
      }
    }

    // ---- Wheels --------------------------------------------------
    const axleFront = spec.frontAxle;
    const axleRear = spec.rearAxle;
    this.addWheel(-this.trackWidth, axleFront, tireMat, rimMat, caliperMat, discMat, true);
    this.addWheel(this.trackWidth, axleFront, tireMat, rimMat, caliperMat, discMat, true);
    this.addWheel(-this.trackWidth, axleRear, tireMat, rimMat, caliperMat, discMat, false);
    this.addWheel(this.trackWidth, axleRear, tireMat, rimMat, caliperMat, discMat, false);

    this.buildGroupFeatures(
      spec,
      bodyWidth,
      front,
      tail,
      roofY,
      axleFront,
      axleRear,
      bodyMat,
      carbonMat,
      accentMat,
      glassMat,
    );

    if (this.widebodyKit) {
      // Aggressive flare kit: wider arches, side blades and a deeper splitter.
      for (const side of [-1, 1]) {
        for (const axle of [axleFront, axleRear]) {
          const flare = this.addBox(
            0.22,
            0.2,
            1.16,
            side * (halfWidth + 0.105),
            0.53,
            axle,
            carbonMat,
          );
          flare.rotation.z = side * 0.06;
          this.addBox(
            0.025,
            0.07,
            0.84,
            side * (halfWidth + 0.22),
            0.61,
            axle,
            accentMat,
          );
        }
        this.addBox(
          0.16,
          0.12,
          2.75,
          side * (halfWidth + 0.16),
          0.3,
          -0.02,
          carbonMat,
        );
        this.addBox(
          0.035,
          0.035,
          2.35,
          side * (halfWidth + 0.25),
          0.35,
          -0.02,
          accentMat,
        );
      }
      const lip = this.addBox(splitterWidth + 0.22, 0.045, 0.6, 0, 0.17, front - 0.24, carbonMat);
      lip.rotation.x = spec.smooth ? -0.04 : -0.075;
    }

    // Widebody arch lips wrap the exposed tyres and break up the side surface.
    const wheelWellMaterial = this.material(
      new THREE.MeshStandardMaterial({
        color: '#040609',
        roughness: 0.94,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
    );
    if (spec.form !== 'formula' && spec.form !== 'buggy') {
    for (const side of [-1, 1] as const) {
      for (const axle of [axleFront, axleRear]) {
        const well = new THREE.Mesh(
          this.track(new THREE.CircleGeometry(0.43, 24)),
          wheelWellMaterial,
        );
        well.position.set(side * (this.bodyHalfWidth + 0.01), 0.37, axle);
        well.rotation.y = side * Math.PI * 0.5;
        this.bodyGroup.add(well);

        const fender = new THREE.Mesh(
          this.track(
            new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2),
          ),
          bodyMat,
        );
        fender.scale.set(0.17, 0.29, 0.64);
        fender.position.set(side * (this.bodyHalfWidth - 0.02), 0.455, axle);
        this.bodyGroup.add(fender);
      }
    }
    }

    // ---- Underglow ------------------------------------------------
    this.underglowMaterial = this.material(
      new THREE.MeshBasicMaterial({
        map: glowTexture,
        color: this.underglowColor === 'NONE' ? '#000000' : this.underglowColor,
        transparent: true,
        opacity: this.underglowColor === 'NONE' ? 0 : 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const glowPlate = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(3.2, 5.3)),
      this.underglowMaterial,
    );
    glowPlate.rotation.x = -Math.PI / 2;
    glowPlate.position.y = 0.045;
    glowPlate.visible = this.underglowColor !== 'NONE';
    this.underglowPlate = glowPlate;
    this.group.add(glowPlate);

    if (this.policeLights) this.buildPoliceLightbar(roofY, carbonMat);
    this.buildHeadlightBeams(front);
    this.setHeadlights(this.headlights);

    this.addExhaustFlames(accentColor);
  }

  private buildGroupFeatures(
    spec: ModelSpec,
    bodyWidth: number,
    front: number,
    tail: number,
    roofY: number,
    axleFront: number,
    axleRear: number,
    body: THREE.Material,
    carbon: THREE.Material,
    accent: THREE.Material,
    glass: THREE.Material,
  ): void {
    const half = this.bodyHalfWidth;
    if (spec.form === 'wagon') {
      for (const side of [-1, 1]) {
        this.addBox(0.06, 0.05, 2.65, side * half * 0.72, roofY + 0.04, -0.55, carbon);
      }
      this.addBox(1.15, 0.08, 0.12, 0, roofY * 0.72 + 0.08, tail + 0.12, carbon);
      this.addBox(1.35, 0.025, 0.05, 0, roofY * 0.72 + 0.15, tail + 0.16, accent);
    } else if (spec.form === 'rally') {
      this.addBox(0.58, 0.12, 0.64, 0, roofY + 0.06, 0.2, carbon);
      this.addBox(0.42, 0.08, 0.28, 0, roofY + 0.16, 0.2, body);
      for (const side of [-1, 1]) {
        this.addBox(0.44, 0.08, 0.08, side * 0.55, 0.58, front - 0.05, carbon);
        this.addBox(0.32, 0.06, 0.06, side * 0.55, 0.58, front - 0.1, accent);
        this.addBox(0.28, 0.2, 0.08, side * 0.75, 0.22, axleRear + 0.25, carbon);
      }
    } else if (spec.form === 'truck') {
      const bedY = 1.02;
      this.addBox(bodyWidth * 0.86, 0.1, 1.45, 0, bedY, tail + 0.75, carbon);
      for (const side of [-1, 1]) {
        this.addBox(0.08, 0.3, 1.55, side * (half - 0.08), bedY + 0.16, tail + 0.75, carbon);
        this.addBox(0.07, 0.62, 0.08, side * (half - 0.22), bedY + 0.42, tail + 1.38, carbon);
      }
      this.addBox(bodyWidth * 0.7, 0.06, 0.08, 0, bedY + 0.72, tail + 1.38, carbon);
      const spare = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.35, 0.35, 0.18, 18)),
        carbon,
      );
      spare.rotation.x = Math.PI / 2;
      spare.position.set(0, 0.72, tail - 0.16);
      this.bodyGroup.add(spare);
      for (let i = 0; i < 3; i++) {
        this.addBox(0.035, 0.22, 0.035, -0.22 + i * 0.22, 0.9, tail - 0.18, accent);
      }
    } else if (spec.form === 'offroad') {
      for (let i = 0; i < 5; i++) {
        this.addBox(0.22, 0.08, 0.08, -0.62 + i * 0.31, roofY + 0.18, 0.25, accent);
      }
      this.addBox(1.55, 0.08, 0.08, 0, roofY + 0.1, 0.25, carbon);
      const spare = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.36, 0.36, 0.18, 18)),
        carbon,
      );
      spare.rotation.x = Math.PI / 2;
      spare.position.set(0, 0.85, tail - 0.2);
      this.bodyGroup.add(spare);
      this.addBox(1.15, 0.08, 0.25, 0, 0.48, front - 0.02, carbon);
      for (const side of [-1, 1]) {
        this.addBox(0.06, 0.4, 0.06, side * 0.5, 0.62, front, carbon);
      }
    } else if (spec.form === 'buggy') {
      for (const side of [-1, 1]) {
        this.addBox(0.055, 1.05, 0.06, side * (half - 0.08), 0.75, -0.2, carbon);
        this.addBox(0.055, 0.06, 1.35, side * (half - 0.08), 1.25, -0.05, carbon);
        this.addBox(0.055, 0.55, 0.05, side * (half - 0.08), 0.62, -1.0, carbon);
      }
      this.addBox(bodyWidth * 0.82, 0.06, 0.06, 0, 1.25, -0.65, carbon);
      this.addBox(0.06, 0.65, 0.06, 0, 0.9, -1.35, carbon);
    }
    if (spec.form === 'truck' || spec.form === 'offroad' || spec.form === 'buggy') {
      const coilMaterial = this.material(
        new THREE.MeshStandardMaterial({
          color: '#d9b23c',
          metalness: 0.8,
          roughness: 0.28,
        }),
      );
      for (const side of [-1, 1]) {
        for (const axle of [axleFront, axleRear]) {
          for (let coil = 0; coil < 5; coil++) {
            const spring = new THREE.Mesh(
              this.track(new THREE.TorusGeometry(0.085, 0.016, 6, 14)),
              coilMaterial,
            );
            spring.rotation.x = Math.PI / 2;
            spring.position.set(
              side * (this.trackWidth - 0.18),
              0.26 + coil * 0.065,
              axle,
            );
            this.bodyGroup.add(spring);
          }
        }
      }
    }
    if (spec.form === 'formula') {
      // Front wing + endplates.
      this.addBox(2.05, 0.035, 0.3, 0, 0.22, front + 0.02, carbon);
      this.addBox(1.82, 0.025, 0.18, 0, 0.3, front - 0.05, carbon);
      for (const side of [-1, 1]) {
        this.addBox(0.035, 0.25, 0.42, side * 1.02, 0.22, front + 0.02, carbon);
        // Sidepod and exposed suspension arms.
        this.addBox(0.3, 0.28, 1.0, side * 0.52, 0.46, -0.05, body);
        this.addBox(0.04, 0.04, 0.72, side * (this.trackWidth - 0.2), 0.34, axleFront, carbon);
        this.addBox(0.04, 0.04, 0.72, side * (this.trackWidth - 0.2), 0.34, axleRear, carbon);
      }
      // Airbox, cockpit rim and Halo.
      this.addBox(0.36, 0.42, 0.58, 0, roofY + 0.28, -0.42, body);
      this.addBox(0.3, 0.1, 0.3, 0, roofY + 0.52, -0.42, carbon);
      const halo = new THREE.Mesh(
        this.track(new THREE.TorusGeometry(0.39, 0.035, 8, 24, Math.PI)),
        carbon,
      );
      halo.rotation.x = Math.PI / 2;
      halo.rotation.z = Math.PI;
      halo.position.set(0, 0.92, -0.05);
      this.bodyGroup.add(halo);
      // Double rear wing.
      for (const side of [-1, 1]) {
        this.addBox(0.06, 0.52, 0.44, side * 0.58, 1.08, tail + 0.18, carbon);
      }
      this.addBox(1.34, 0.04, 0.38, 0, 1.08, tail + 0.18, carbon);
      this.addBox(1.2, 0.035, 0.32, 0, 1.36, tail + 0.1, carbon);
    } else if (spec.form === 'lmp') {
      for (const side of [-1, 1]) {
        this.addBox(0.28, 0.22, 1.0, side * 0.55, 0.46, 0.85, body);
        this.addBox(0.24, 0.2, 1.0, side * 0.55, 0.44, -0.85, body);
      }
      this.addBox(1.7, 0.26, 0.5, 0, 0.3, front - 0.12, carbon);
      this.addBox(1.9, 0.04, 0.45, 0, 1.18, tail + 0.2, carbon);
      for (const side of [-1, 1]) {
        this.addBox(0.05, 0.45, 0.46, side * 0.94, 1.08, tail + 0.2, carbon);
      }
      this.addBox(0.32, 0.1, 0.8, 0, roofY + 0.02, -0.8, glass);
    } else if (spec.form === 'hyper') {
      for (const side of [-1, 1]) {
        const fin = this.addBox(0.035, 0.34, 0.7, side * (half + 0.04), 0.62, tail + 0.55, carbon);
        fin.rotation.z = side * 0.08;
      }
      this.addBox(0.06, 0.28, 0.6, 0, 0.92, tail + 0.5, carbon);
    }
  }

  private buildCanopy(
    spec: ModelSpec,
    roofY: number,
    glass: THREE.Material,
    carbon: THREE.Material,
  ): void {
    const canopy = new THREE.Mesh(this.track(makeCanopyGeometry(spec, roofY)), glass);
    this.bodyGroup.add(canopy);

    const baseHalf = spec.bodyWidth / 2;
    for (const side of [-1, 1] as const) {
      this.addPillarRod(
        new THREE.Vector3(side * baseHalf * 0.74, roofY * 0.7, 0.7),
        new THREE.Vector3(side * baseHalf * 0.38, roofY * 0.95, 0.18),
        0.032,
        carbon,
      );
      this.addPillarRod(
        new THREE.Vector3(side * baseHalf * 0.92, roofY * 0.62, 0.2),
        new THREE.Vector3(side * baseHalf * 0.4, roofY * 0.93, -0.35),
        0.03,
        carbon,
      );
      this.addPillarRod(
        new THREE.Vector3(side * baseHalf * 0.88, roofY * 0.61, -0.62),
        new THREE.Vector3(side * baseHalf * 0.4, roofY * 0.9, -1.24),
        0.034,
        carbon,
      );
    }
    this.addBox(baseHalf * 0.86, 0.032, 0.05, 0, roofY * 0.962, 0.2, carbon);
    this.addBox(baseHalf * 0.72, 0.03, 0.045, 0, roofY * 0.91, -1.22, carbon);
  }

  private addPillarRod(
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
    material: THREE.Material,
  ): void {
    const direction = new THREE.Vector3().subVectors(b, a);
    const length = direction.length();
    if (length <= 1e-5) return;
    const rod = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(radius, radius, length, 6)),
      material,
    );
    rod.position.copy(a).add(b).multiplyScalar(0.5);
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    this.bodyGroup.add(rod);
  }

  private buildHeadlightBeams(front: number): void {
    const group = new THREE.Group();
    const beamTexture = makeHeadlightBeamTexture();
    const groundTexture = makeGroundLightTexture();
    this.textures.push(beamTexture, groundTexture);
    const beamMaterial = this.material(
      new THREE.MeshBasicMaterial({
        map: beamTexture,
        color: '#eaf8ff',
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const groundMaterial = this.material(
      new THREE.MeshBasicMaterial({
        map: groundTexture,
        color: '#d8f5ff',
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );

    // Lamps sit at y≈0.52; shafts fall exactly 7° to the asphalt.
    const mountY = 0.52;
    const endY = 0.02;
    const drop = mountY - endY;
    const length = drop / Math.tan((7 * Math.PI) / 180);

    const makeBeamPlane = (
      nearHalfX: number,
      farHalfX: number,
      nearHalfY: number,
      farHalfY: number,
      vertical: boolean,
    ): THREE.BufferGeometry => {
      const nx = vertical ? 0 : nearHalfX;
      const fx = vertical ? 0 : farHalfX;
      const positions = [
        -nx, -nearHalfY, 0,
        nx, nearHalfY, 0,
        -fx, -drop - farHalfY, length,
        fx, -drop + farHalfY, length,
      ];
      const uvs = [0, 1, 1, 1, 0, 0, 1, 0];
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex([0, 2, 1, 1, 2, 3]);
      geometry.computeVertexNormals();
      return this.track(geometry);
    };

    const horizontalGeometry = makeBeamPlane(0.035, 0.42, 0, 0, false);
    const verticalGeometry = makeBeamPlane(0, 0, 0.015, 0.13, true);
    for (const side of [-1, 1]) {
      const mount = new THREE.Group();
      mount.position.set(side * 0.55, mountY, front - 0.06);
      const horizontal = new THREE.Mesh(horizontalGeometry, beamMaterial);
      horizontal.renderOrder = 3;
      horizontal.frustumCulled = false;
      mount.add(horizontal);
      // A single gently outboard blade gives the shaft volume from the front
      // and rear without the crossed "X" of two mirrored planes.
      const blade = new THREE.Mesh(verticalGeometry, beamMaterial);
      blade.rotation.y = side * 0.14;
      blade.renderOrder = 3;
      blade.frustumCulled = false;
      mount.add(blade);
      group.add(mount);
    }

    // Soft fan of light on the asphalt, ~2 m to 18 m ahead of the nose.
    const poolGeometry = new THREE.PlaneGeometry(7.2, 16);
    poolGeometry.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(this.track(poolGeometry), groundMaterial);
    pool.position.set(0, 0.04, front + 8.15);
    pool.renderOrder = 2;
    pool.frustumCulled = false;
    this.groundLight = pool;
    group.add(pool);

    group.visible = false;
    this.headlightGroup = group;
    this.bodyGroup.add(group);
  }

  setHeadlights(active: boolean): void {
    if (this.headlightGroup) this.headlightGroup.visible = active && !this.ghost;
    if (this.groundLight) this.groundLight.visible = active && !this.ghost;
  }

  setUnderglowBoost(boost: number): void {
    this.underglowBoost = THREE.MathUtils.clamp(boost, 0.4, 2);
    this.underglowPlate?.scale.setScalar(1 + (this.underglowBoost - 1) * 0.28);
  }

  setNightMode(active: boolean): void {
    this.nightMode = active;
  }

  private buildPoliceLightbar(roofY: number, carbon: THREE.Material): void {
    const bar = this.addBox(1.18, 0.055, 0.28, 0, roofY + 0.04, -0.34, carbon);
    bar.rotation.x = -0.02;
    this.policeRedMaterial = this.material(
      new THREE.MeshBasicMaterial({ color: '#ff2038', toneMapped: false }),
    );
    this.policeBlueMaterial = this.material(
      new THREE.MeshBasicMaterial({ color: '#2f8dff', toneMapped: false }),
    );
    this.addBox(0.4, 0.045, 0.16, -0.27, roofY + 0.09, -0.34, this.policeRedMaterial);
    this.addBox(0.4, 0.045, 0.16, 0.27, roofY + 0.09, -0.34, this.policeBlueMaterial);
  }

  private addRoundLamp(
    x: number,
    y: number,
    z: number,
    radius: number,
    ringMaterial: THREE.Material,
    coreMaterial: THREE.Material,
  ): void {
    const ring = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(radius, radius, 0.04, 20)),
      ringMaterial,
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, y, z);
    this.bodyGroup.add(ring);
    const core = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, 0.045, 16)),
      coreMaterial,
    );
    core.rotation.x = Math.PI / 2;
    core.position.set(x, y, z - 0.012);
    this.bodyGroup.add(core);
  }

  /**
   * Distinct noses for the seven machines. These signatures sit on top of the
   * shared splitter/headlight base: pop-up pods, kidney bars, arrow DRLs,
   * vertical-slat grilles, quad lamps and the SVJ's Y-shaped clusters.
   */
  private buildFrontSignature(
    front: number,
    carbon: THREE.Material,
    accent: THREE.Material,
    headlight: THREE.Material,
    body: THREE.Material,
  ): void {
    const z = front - 0.06;
    switch (this.style) {
      case 'supra-98': {
        this.addBox(1.05, 0.14, 0.06, 0, 0.39, z, carbon);
        for (const side of [-1, 1]) {
          this.addBox(0.38, 0.055, 0.025, side * 0.41, 0.67, z - 0.01, headlight);
          this.addBox(0.56, 0.018, 0.028, side * 0.52, 0.61, z, accent).rotation.z =
            side * 0.08;
          this.addRoundLamp(side * 0.52, 0.56, z - 0.03, 0.09, carbon, headlight);
        }
        break;
      }
      case 'nsx-r92': {
        for (const side of [-1, 1]) {
          this.addBox(0.5, 0.075, 0.5, side * 0.54, 0.73, front - 0.33, carbon);
          this.addBox(0.48, 0.026, 0.035, side * 0.55, 0.7, z, headlight);
          this.addBox(0.52, 0.018, 0.025, side * 0.56, 0.65, z - 0.01, accent);
        }
        this.addBox(1.5, 0.09, 0.05, 0, 0.34, z, carbon);
        break;
      }
      case 'm3-gtr': {
        for (const side of [-1, 1]) {
          this.addBox(0.32, 0.34, 0.035, side * 0.2, 0.57, z, carbon);
          this.addBox(0.28, 0.3, 0.02, side * 0.2, 0.57, z - 0.025, body);
          this.addBox(0.018, 0.3, 0.02, side * 0.34, 0.57, z - 0.03, accent);
        }
        for (const side of [-1, 1]) {
          this.addBox(0.42, 0.075, 0.025, side * 0.72, 0.6, z, headlight);
          this.addBox(0.06, 0.25, 0.03, side * 0.45, 0.47, z, accent);
        }
        break;
      }
      case 'r8-v10': {
        for (const side of [-1, 1]) {
          this.addBox(0.6, 0.18, 0.05, side * 0.6, 0.4, z, carbon);
          for (let i = 0; i < 3; i++) {
            const bar = this.addBox(0.34, 0.022, 0.028, side * 0.55, 0.59 + i * 0.045, z, headlight);
            bar.rotation.z = side * (0.22 + i * 0.18);
          }
          this.addBox(0.4, 0.016, 0.025, side * 0.58, 0.55, z - 0.01, accent);
        }
        break;
      }
      case 'amg-gt': {
        this.addBox(1.18, 0.38, 0.05, 0, 0.5, z, carbon);
        for (let i = 0; i < 7; i++) {
          const slat = this.addBox(0.018, 0.34, 0.025, -0.48 + i * 0.16, 0.5, z - 0.03, accent);
          slat.rotation.z = 0.04;
        }
        for (const side of [-1, 1]) {
          this.addBox(0.46, 0.05, 0.025, side * 0.8, 0.62, z, headlight);
          this.addBox(0.36, 0.018, 0.02, side * 0.8, 0.58, z - 0.01, accent);
        }
        break;
      }
      case 'f40-scuderia': {
        this.addBox(1.35, 0.17, 0.06, 0, 0.33, z, carbon);
        for (const side of [-1, 1]) {
          this.addBox(0.44, 0.11, 0.035, side * 0.56, 0.57, z, headlight);
          this.addBox(0.46, 0.018, 0.026, side * 0.57, 0.64, z - 0.01, accent);
          this.addBox(0.24, 0.2, 0.04, side * 0.86, 0.41, z, carbon);
        }
        break;
      }
      case 'svj-bull': {
        this.addBox(0.68, 0.2, 0.05, 0, 0.43, z, carbon);
        const hex = new THREE.Mesh(
          this.track(new THREE.CylinderGeometry(0.29, 0.29, 0.06, 6)),
          carbon,
        );
        hex.rotation.x = Math.PI / 2;
        hex.position.set(0, 0.44, z - 0.05);
        this.bodyGroup.add(hex);
        for (const side of [-1, 1]) {
          const upperA = this.addBox(0.34, 0.026, 0.03, side * 0.57, 0.67, z, headlight);
          upperA.rotation.z = side * 0.5;
          const upperB = this.addBox(0.3, 0.024, 0.03, side * 0.66, 0.57, z, headlight);
          upperB.rotation.z = -side * 0.35;
          const lower = this.addBox(0.34, 0.022, 0.03, side * 0.55, 0.51, z, headlight);
          lower.rotation.z = side * 0.14;
          const yGlow = this.addBox(0.025, 0.24, 0.025, side * 0.55, 0.59, z - 0.01, accent);
          yGlow.rotation.z = side * 0.18;
        }
        break;
      }
      case 'gtr-r34': {
        this.addBox(1.5, 0.16, 0.06, 0, 0.39, z, carbon);
        for (const side of [-1, 1]) {
          this.addBox(0.24, 0.1, 0.035, side * 0.36, 0.61, z, headlight);
          this.addRoundLamp(side * 0.66, 0.61, z - 0.025, 0.075, carbon, headlight);
          this.addBox(0.42, 0.02, 0.025, side * 0.55, 0.54, z, accent);
          this.addBox(0.2, 0.17, 0.04, side * 0.84, 0.4, z, carbon);
        }
        break;
      }
      case 'rx7-fd': {
        for (const side of [-1, 1]) {
          this.addBox(0.46, 0.035, 0.34, side * 0.57, 0.76, front - 0.27, carbon);
          this.addBox(0.4, 0.03, 0.035, side * 0.57, 0.73, z, headlight);
          this.addBox(0.35, 0.018, 0.025, side * 0.57, 0.67, z - 0.01, accent);
        }
        this.addBox(1.32, 0.1, 0.045, 0, 0.33, z, carbon);
        break;
      }
      case 'huayra-bc': {
        this.addBox(1.36, 0.14, 0.055, 0, 0.34, z, carbon);
        for (const side of [-1, 1]) {
          for (let i = 0; i < 2; i++) {
            const flap = this.addBox(
              0.36,
              0.025,
              0.22,
              side * (0.48 + i * 0.27),
              0.58 + i * 0.11,
              z - 0.05,
              i === 0 ? headlight : accent,
            );
            flap.rotation.z = side * (0.12 + i * 0.12);
          }
        }
        const intake = new THREE.Mesh(
          this.track(new THREE.CylinderGeometry(0.24, 0.24, 0.055, 8)),
          carbon,
        );
        intake.rotation.x = Math.PI / 2;
        intake.position.set(0, 0.43, z - 0.03);
        this.bodyGroup.add(intake);
        break;
      }
      case 'jesko-abs': {
        this.addBox(1.46, 0.1, 0.055, 0, 0.34, z, carbon);
        for (const side of [-1, 1]) {
          const upper = this.addBox(0.42, 0.024, 0.03, side * 0.55, 0.64, z, headlight);
          upper.rotation.z = side * 0.2;
          const lower = this.addBox(0.2, 0.022, 0.03, side * 0.78, 0.55, z, headlight);
          lower.rotation.z = -side * 0.35;
          this.addBox(0.025, 0.2, 0.03, side * 0.72, 0.58, z - 0.01, accent);
        }
        this.addBox(0.46, 0.18, 0.04, 0, 0.44, z, carbon);
        break;
      }
      case 'chiron-ss': {
        // Recess the four-lamp signature into the nose so no sharp LED box
        // protrudes through the front bodywork.
        this.addBox(1.72, 0.11, 0.04, 0, 0.34, z - 0.025, carbon);
        for (const side of [-1, 1]) {
          this.addBox(0.38, 0.024, 0.016, side * 0.55, 0.62, z - 0.02, headlight);
          this.addBox(0.026, 0.19, 0.016, side * 0.76, 0.61, z - 0.025, headlight);
          this.addBox(0.022, 0.18, 0.014, side * 0.71, 0.58, z - 0.035, accent);
          this.addRoundLamp(side * 0.54, 0.56, z - 0.04, 0.055, carbon, headlight);
        }
        break;
      }
      default:
        break;
    }
  }

  private buildTailSignature(
    tail: number,
    carbon: THREE.Material,
    accent: THREE.Material,
    tailLamp: THREE.Material,
    tailCore: THREE.Material,
  ): void {
    const z = tail - 0.03;
    switch (this.style) {
      case 'supra-98': {
        this.addBox(1.7, 0.26, 0.05, 0, 0.68, z + 0.01, carbon);
        for (const side of [-1, 1]) {
          this.addRoundLamp(side * 0.4, 0.68, z, 0.115, tailLamp, tailCore);
          this.addRoundLamp(side * 0.72, 0.68, z, 0.115, tailLamp, tailCore);
        }
        this.addBox(1.15, 0.015, 0.02, 0, 0.51, z, accent);
        break;
      }
      case 'nsx-r92': {
        this.addBox(1.86, 0.1, 0.04, 0, 0.7, z, tailLamp);
        this.addBox(1.1, 0.065, 0.05, 0, 0.7, z - 0.01, carbon);
        for (const side of [-1, 1]) {
          this.addBox(0.16, 0.04, 0.04, side * 0.73, 0.64, z, tailCore);
        }
        break;
      }
      case 'm3-gtr': {
        for (const side of [-1, 1]) {
          this.addBox(0.58, 0.13, 0.04, side * 0.58, 0.69, z, tailLamp);
          this.addBox(0.48, 0.035, 0.045, side * 0.58, 0.69, z - 0.01, tailCore);
          this.addBox(0.15, 0.14, 0.035, side * 0.24, 0.69, z, accent);
        }
        break;
      }
      case 'r8-v10': {
        for (const side of [-1, 1]) {
          this.addBox(0.58, 0.05, 0.04, side * 0.6, 0.69, z, tailLamp);
          this.addBox(0.42, 0.018, 0.04, side * 0.6, 0.65, z, tailCore);
        }
        this.addBox(1.3, 0.022, 0.03, 0, 0.74, z, accent);
        break;
      }
      case 'amg-gt': {
        this.addBox(1.74, 0.026, 0.035, 0, 0.7, z, tailLamp);
        for (const side of [-1, 1]) {
          this.addBox(0.28, 0.06, 0.04, side * 0.71, 0.66, z, tailCore);
        }
        break;
      }
      case 'f40-scuderia': {
        this.addBox(1.74, 0.28, 0.06, 0, 0.66, z + 0.01, carbon);
        for (const side of [-1, 1]) {
          this.addRoundLamp(side * 0.4, 0.68, z, 0.105, tailLamp, tailCore);
          this.addRoundLamp(side * 0.72, 0.68, z, 0.105, tailLamp, tailCore);
        }
        this.addBox(1.5, 0.02, 0.025, 0, 0.49, z, accent);
        break;
      }
      case 'svj-bull': {
        for (const side of [-1, 1]) {
          const upper = this.addBox(0.42, 0.03, 0.035, side * 0.58, 0.7, z, tailLamp);
          upper.rotation.z = side * 0.25;
          const lower = this.addBox(0.38, 0.028, 0.035, side * 0.58, 0.6, z, tailLamp);
          lower.rotation.z = -side * 0.22;
          this.addBox(0.022, 0.19, 0.03, side * 0.72, 0.65, z, accent);
        }
        break;
      }
      case 'gtr-r34': {
        this.addBox(1.82, 0.3, 0.06, 0, 0.68, z + 0.01, carbon);
        for (const side of [-1, 1]) {
          this.addRoundLamp(side * 0.36, 0.68, z, 0.1, tailLamp, tailCore);
          this.addRoundLamp(side * 0.65, 0.68, z, 0.1, tailLamp, tailCore);
        }
        this.addBox(1.4, 0.018, 0.025, 0, 0.48, z, accent);
        break;
      }
      case 'rx7-fd': {
        this.addBox(1.7, 0.07, 0.04, 0, 0.71, z, tailLamp);
        for (const side of [-1, 1]) {
          this.addRoundLamp(side * 0.56, 0.67, z, 0.065, tailLamp, tailCore);
          this.addBox(0.18, 0.035, 0.035, side * 0.78, 0.64, z, tailCore);
        }
        this.addBox(1.15, 0.018, 0.03, 0, 0.49, z, accent);
        break;
      }
      case 'huayra-bc': {
        this.addBox(1.66, 0.06, 0.04, 0, 0.72, z, tailLamp);
        this.addBox(1.3, 0.035, 0.045, 0, 0.72, z - 0.01, carbon);
        for (const side of [-1, 1]) {
          const flap = this.addBox(0.46, 0.022, 0.24, side * 0.56, 0.82, z - 0.06, carbon);
          flap.rotation.z = side * 0.2;
          this.addBox(0.42, 0.012, 0.035, side * 0.56, 0.85, z - 0.1, accent);
        }
        break;
      }
      case 'jesko-abs': {
        this.addBox(1.86, 0.035, 0.035, 0, 0.72, z, tailLamp);
        this.addBox(1.3, 0.028, 0.045, 0, 0.72, z - 0.01, tailCore);
        this.addBox(0.05, 0.34, 0.05, 0, 0.82, z - 0.1, carbon);
        break;
      }
      case 'chiron-ss': {
        this.addBox(2.02, 0.08, 0.045, 0, 0.71, z, tailLamp);
        for (const side of [-1, 1]) {
          this.addBox(0.28, 0.28, 0.04, side * 0.9, 0.68, z + 0.005, carbon);
          this.addBox(0.035, 0.26, 0.035, side * 0.85, 0.68, z - 0.01, tailCore);
        }
        this.addBox(1.6, 0.018, 0.025, 0, 0.49, z, accent);
        break;
      }
      default:
        break;
    }
  }

  private buildSideSignature(
    halfWidth: number,
    roofY: number,
    carbon: THREE.Material,
    accent: THREE.Material,
    glass: THREE.Material,
  ): void {
    if (this.style === 'r8-v10') {
      const bladeMaterial = this.material(
        new THREE.MeshPhysicalMaterial({
          color: '#05070b',
          metalness: 0.82,
          roughness: 0.3,
          clearcoat: 0.4,
          side: THREE.DoubleSide,
        }),
      );
      for (const side of [-1, 1]) {
        const x = side * (halfWidth + 0.055);
        const blade = new THREE.Mesh(
          this.track(
            makeQuad([
              new THREE.Vector3(x, 0.42, 0.52),
              new THREE.Vector3(x, 0.9, 0.18),
              new THREE.Vector3(x, 0.78, -0.82),
              new THREE.Vector3(x, 0.36, -0.6),
            ]),
          ),
          bladeMaterial,
        );
        this.bodyGroup.add(blade);
        this.addBox(0.025, 0.22, 0.035, side * (halfWidth + 0.07), 0.68, -0.15, accent);
      }
    }

    if (this.style === 'nsx-r92' || this.style === 'f40-scuderia' || this.style === 'svj-bull') {
      const count = this.style === 'f40-scuderia' ? 2 : 1;
      for (const side of [-1, 1]) {
        for (let i = 0; i < count; i++) {
          const z = this.style === 'f40-scuderia' ? 0.55 - i * 0.72 : -0.52;
          this.addBox(
            0.05,
            this.style === 'svj-bull' ? 0.28 : 0.23,
            this.style === 'svj-bull' ? 0.9 : 0.72,
            side * (halfWidth + 0.015),
            0.5,
            z,
            carbon,
          );
          this.addBox(
            0.018,
            0.12,
            0.03,
            side * (halfWidth + 0.045),
            0.63,
            z + 0.12,
            accent,
          );
        }
      }
    }

    if (this.style === 'gtr-r34') {
      for (const side of [-1, 1]) {
        this.addBox(0.05, 0.16, 0.9, side * (halfWidth + 0.015), 0.5, -0.22, carbon);
        this.addBox(0.018, 0.1, 0.04, side * (halfWidth + 0.045), 0.62, -0.22, accent);
        this.addBox(0.18, 0.12, 1.1, side * (halfWidth + 0.04), 0.4, 0.62, carbon);
      }
    }
    if (this.style === 'rx7-fd') {
      for (const side of [-1, 1]) {
        this.addBox(0.05, 0.24, 0.95, side * (halfWidth + 0.02), 0.52, -0.5, carbon);
        this.addBox(0.018, 0.11, 0.04, side * (halfWidth + 0.05), 0.64, -0.35, accent);
      }
    }
    if (this.style === 'huayra-bc') {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 2; i++) {
          this.addBox(
            0.05,
            0.2,
            0.55,
            side * (halfWidth + 0.02),
            0.5 + i * 0.035,
            0.1 - i * 0.72,
            carbon,
          );
          this.addBox(
            0.016,
            0.05,
            0.04,
            side * (halfWidth + 0.05),
            0.61 + i * 0.035,
            0.22 - i * 0.72,
            accent,
          );
        }
      }
    }
    if (this.style === 'jesko-abs') {
      for (const side of [-1, 1]) {
        this.addBox(0.06, 0.28, 1.2, side * (halfWidth + 0.02), 0.5, -0.38, carbon);
        this.addBox(0.018, 0.13, 0.05, side * (halfWidth + 0.055), 0.63, -0.05, accent);
      }
    }
    if (this.style === 'chiron-ss') {
      for (const side of [-1, 1]) {
        this.addBox(0.028, 0.035, 1.7, side * (halfWidth + 0.04), 0.7, 0.08, accent);
        this.addBox(0.028, 0.28, 0.035, side * (halfWidth + 0.04), 0.7, 0.92, accent);
        this.addBox(0.028, 0.28, 0.035, side * (halfWidth + 0.04), 0.55, -0.76, accent);
        this.addBox(0.05, 0.18, 0.55, side * (halfWidth + 0.015), 0.48, -0.05, carbon);
      }
    }

    if (
      this.style === 'r8-v10' ||
      this.style === 'svj-bull' ||
      this.style === 'huayra-bc' ||
      this.style === 'jesko-abs' ||
      this.style === 'chiron-ss'
    ) {
      const engineCover = new THREE.Mesh(
        this.track(
          makeQuad([
            new THREE.Vector3(-0.68, roofY * 0.79, this.rear + 0.55),
            new THREE.Vector3(0.68, roofY * 0.79, this.rear + 0.55),
            new THREE.Vector3(0.58, roofY * 0.84, this.rear + 1.45),
            new THREE.Vector3(-0.58, roofY * 0.84, this.rear + 1.45),
          ]),
        ),
        glass,
      );
      this.bodyGroup.add(engineCover);
    }
  }

  private buildWing(
    spec: ModelSpec,
    bodyWidth: number,
    carbon: THREE.Material,
    accent: THREE.Material,
  ): void {
    const tail = this.rear;
    const addSupports = (width: number, y: number, z: number, height: number): void => {
      const embed = 0.48;
      const plateHeight = height + embed;
      for (const side of [-1, 1]) {
        const x = side * (width / 2 - 0.23);
        // Thick twin plates run below the deck line and disappear into the
        // trunk lid, so the wing can never look detached from the body.
        this.addBox(0.062, plateHeight, 0.16, x, y - plateHeight / 2, z - 0.085, carbon);
        this.addBox(0.062, plateHeight, 0.16, x, y - plateHeight / 2, z + 0.085, carbon);
        this.addBox(0.085, 0.038, 0.3, x, y - 0.018, z, carbon);
        this.addBox(0.085, 0.04, 0.28, x, y - height - 0.2, z, carbon);
      }
    };

    switch (spec.wing) {
      case 'supra': {
        const width = bodyWidth + 0.32;
        addSupports(width, 1.42, tail + 0.46, 0.45);
        const wing = this.addBox(width, 0.055, 0.45, 0, 1.44, tail + 0.5, carbon);
        wing.rotation.x = -0.08;
        for (const side of [-1, 1]) {
          const tip = this.addBox(0.06, 0.26, 0.5, side * (width / 2), 1.5, tail + 0.5, carbon);
          tip.rotation.z = side * 0.08;
        }
        this.addBox(width, 0.014, 0.05, 0, 1.47, tail + 0.31, accent);
        break;
      }
      case 'nsx': {
        const width = bodyWidth + 0.12;
        addSupports(width, 0.94, tail + 0.34, 0.16);
        const wing = this.addBox(width, 0.04, 0.34, 0, 0.96, tail + 0.36, carbon);
        wing.rotation.x = -0.12;
        this.addBox(width * 0.9, 0.012, 0.035, 0, 0.985, tail + 0.22, accent);
        break;
      }
      case 'dtm': {
        const width = bodyWidth + 0.3;
        addSupports(width, 1.26, tail + 0.4, 0.42);
        const wing = this.addBox(width, 0.06, 0.48, 0, 1.29, tail + 0.42, carbon);
        wing.rotation.x = -0.05;
        for (const side of [-1, 1]) {
          this.addBox(0.055, 0.42, 0.58, side * (width / 2), 1.29, tail + 0.4, carbon);
        }
        this.addBox(width, 0.014, 0.045, 0, 1.32, tail + 0.24, accent);
        break;
      }
      case 'duck': {
        const width = bodyWidth + 0.16;
        const wing = this.addBox(width, 0.045, 0.4, 0, 0.92, tail + 0.35, carbon);
        wing.rotation.x = -0.2;
        for (const side of [-1, 1]) {
          this.addBox(0.05, 0.11, 0.34, side * (width / 2), 0.97, tail + 0.34, carbon);
        }
        this.addBox(width * 0.85, 0.012, 0.04, 0, 0.95, tail + 0.2, accent);
        break;
      }
      case 'active': {
        const width = bodyWidth + 0.15;
        addSupports(width, 0.98, tail + 0.3, 0.18);
        const wing = this.addBox(width, 0.035, 0.34, 0, 1.0, tail + 0.3, carbon);
        wing.rotation.x = -0.16;
        this.addBox(width * 0.9, 0.011, 0.035, 0, 1.025, tail + 0.18, accent);
        break;
      }
      case 'f40': {
        const width = bodyWidth + 0.28;
        addSupports(width, 1.2, tail + 0.33, 0.38);
        this.addBox(width, 0.07, 0.5, 0, 1.23, tail + 0.36, carbon);
        for (const side of [-1, 1]) {
          this.addBox(0.06, 0.46, 0.55, side * (width / 2), 1.23, tail + 0.35, carbon);
        }
        this.addBox(width, 0.016, 0.05, 0, 1.27, tail + 0.19, accent);
        break;
      }
      case 'svj': {
        const width = bodyWidth + 0.34;
        addSupports(width, 1.28, tail + 0.34, 0.48);
        const wing = this.addBox(width, 0.06, 0.5, 0, 1.31, tail + 0.37, carbon);
        wing.rotation.x = -0.08;
        for (const side of [-1, 1]) {
          this.addBox(0.06, 0.34, 0.6, side * (width / 2), 1.33, tail + 0.37, carbon);
        }
        this.addBox(0.045, 0.36, 0.52, 0, 1.13, tail + 0.36, carbon);
        this.addBox(width, 0.015, 0.045, 0, 1.34, tail + 0.2, accent);
        break;
      }
      case 'gtr': {
        const width = bodyWidth + 0.3;
        addSupports(width, 1.3, tail + 0.38, 0.44);
        const wing = this.addBox(width, 0.07, 0.52, 0, 1.33, tail + 0.4, carbon);
        wing.rotation.x = -0.06;
        for (const side of [-1, 1]) {
          this.addBox(0.065, 0.34, 0.62, side * (width / 2), 1.35, tail + 0.39, carbon);
          this.addBox(0.02, 0.36, 0.045, side * (width / 2 + 0.035), 1.36, tail + 0.26, accent);
        }
        break;
      }
      case 'rx7': {
        const width = bodyWidth + 0.36;
        addSupports(width, 1.18, tail + 0.42, 0.42);
        const wing = this.addBox(width, 0.06, 0.56, 0, 1.21, tail + 0.44, carbon);
        wing.rotation.x = -0.1;
        for (const side of [-1, 1]) {
          this.addBox(0.055, 0.46, 0.7, side * (width / 2), 1.23, tail + 0.42, carbon);
          this.addBox(0.018, 0.04, 0.5, side * (width / 2 + 0.03), 1.42, tail + 0.42, accent);
        }
        break;
      }
      case 'huayra': {
        for (const side of [-1, 1]) {
          for (let i = 0; i < 2; i++) {
            const flap = this.addBox(
              0.54,
              0.035,
              0.3,
              side * (0.38 + i * 0.37),
              0.9 + i * 0.07,
              tail + 0.24,
              carbon,
            );
            flap.rotation.x = -0.2;
            flap.rotation.z = side * 0.08;
            this.addBox(
              0.5,
              0.012,
              0.04,
              side * (0.38 + i * 0.37),
              0.925 + i * 0.07,
              tail + 0.12,
              accent,
            );
          }
        }
        const spine = this.addBox(0.06, 0.12, 0.46, 0, 0.94, tail + 0.2, carbon);
        spine.rotation.x = -0.2;
        break;
      }
      case 'jesko': {
        const width = bodyWidth + 0.42;
        addSupports(width, 1.54, tail + 0.5, 0.62);
        const lower = this.addBox(width, 0.055, 0.5, 0, 1.54, tail + 0.52, carbon);
        lower.rotation.x = -0.08;
        const upper = this.addBox(width * 0.94, 0.05, 0.44, 0, 1.82, tail + 0.45, carbon);
        upper.rotation.x = -0.14;
        for (const side of [-1, 1]) {
          this.addBox(0.055, 0.5, 0.68, side * (width / 2), 1.68, tail + 0.48, carbon);
        }
        this.addBox(width * 0.9, 0.014, 0.045, 0, 1.85, tail + 0.3, accent);
        break;
      }
      case 'chiron': {
        const width = bodyWidth + 0.2;
        addSupports(width, 1.04, tail + 0.32, 0.18);
        const wing = this.addBox(width, 0.04, 0.36, 0, 1.06, tail + 0.34, carbon);
        wing.rotation.x = -0.16;
        for (const side of [-1, 1]) {
          this.addBox(0.04, 0.1, 0.3, side * (width / 2), 1.11, tail + 0.33, carbon);
        }
        this.addBox(width * 0.88, 0.012, 0.04, 0, 1.085, tail + 0.2, accent);
        break;
      }
      default:
        break;
    }
  }

  private buildNeonTrail(accentColor: string): void {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 128;
    const context = canvas.getContext('2d')!;
    const gradient = context.createLinearGradient(0, 128, 0, 0);
    gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.5)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 8, 128);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    this.textures.push(texture);
    for (const side of [-1, 1]) {
      const material = this.material(
        new THREE.MeshBasicMaterial({
          map: texture,
          color: accentColor,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      const mesh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(0.17, 3.6)), material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(side * (this.bodyHalfWidth + 0.12), 0.29, this.rear - 1.45);
      mesh.renderOrder = 4;
      this.bodyGroup.add(mesh);
      this.neonTrailMeshes.push(mesh);
      this.neonTrailMaterials.push(material);
    }
  }

  private addExhaustFlames(accentColor: string): void {
    const palettes: Record<FlameColor, { outer: string; mid: string; glow: string }> = {
      CYAN_BLUE: { outer: '#2fc8ff', mid: '#6f7dff', glow: '#45e7ff' },
      NEON_PURPLE: { outer: '#ff3cac', mid: '#8a5cff', glow: '#ff4fc8' },
      SOLAR_GOLD: { outer: '#ff8a1f', mid: '#ffd166', glow: '#ffb347' },
      TOXIC_GREEN: { outer: '#39ff88', mid: '#c8ff3d', glow: '#75ffb0' },
    };
    const palette = palettes[this.flameColor];
    this.flameOuterMaterial = this.material(
      new THREE.MeshBasicMaterial({
        color: palette.outer,
        transparent: true,
        opacity: 0.38,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.flameMidMaterial = this.material(
      new THREE.MeshBasicMaterial({
        color: palette.mid,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.flameInnerMaterial = this.material(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    for (let i = 0; i < this.exhaustTips.length; i++) {
      const tip = this.exhaustTips[i]!;
      const side = tip.x < 0 ? 1 : -1;
      const outer = new THREE.Mesh(
        this.track(new THREE.ConeGeometry(0.18, 1.7, 9, 1, true)),
        this.flameOuterMaterial,
      );
      outer.rotation.set(-Math.PI / 2, side * 0.28, 0);
      const middle = new THREE.Mesh(
        this.track(new THREE.ConeGeometry(0.105, 1.3, 9, 1, true)),
        this.flameMidMaterial,
      );
      middle.rotation.set(-Math.PI / 2, side * 0.32, 0);
      const inner = new THREE.Mesh(
        this.track(new THREE.ConeGeometry(0.055, 0.95, 8, 1, true)),
        this.flameInnerMaterial,
      );
      inner.rotation.set(-Math.PI / 2, side * 0.36, 0);
      outer.position.set(tip.x, tip.y, tip.z - 0.85);
      middle.position.set(tip.x, tip.y, tip.z - 0.65);
      inner.position.set(tip.x, tip.y, tip.z - 0.475);
      outer.visible = false;
      middle.visible = false;
      inner.visible = false;
      this.bodyGroup.add(outer, middle, inner);
      this.flames.push({ outer, middle, inner, tipZ: tip.z, seed: i * 2.7 + 1 });
    }

    this.flameGlowMaterial = this.material(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: palette.glow || accentColor,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    for (const tip of this.exhaustTips) {
      const sprite = new THREE.Sprite(this.flameGlowMaterial);
      sprite.position.set(tip.x, tip.y, tip.z - 0.1);
      sprite.scale.set(0.01, 0.01, 1);
      this.bodyGroup.add(sprite);
      this.flameGlows.push(sprite);
    }
  }

  private addWheel(
    x: number,
    z: number,
    tireMaterial: THREE.Material,
    rimMaterial: THREE.Material,
    caliperMaterial: THREE.Material,
    discMaterial: THREE.Material,
    steering: boolean,
  ): void {
    const outward = Math.sign(x);
    const steerGroup = new THREE.Group();
    steerGroup.position.set(x, this.wheelRadius, z);
    const spinGroup = new THREE.Group();
    steerGroup.add(spinGroup);

    if (this.detail === 'simple') {
      const tire = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(this.wheelRadius, this.wheelRadius, this.wheelWidth, 20)),
        tireMaterial,
      );
      tire.rotation.z = Math.PI / 2;
      spinGroup.add(tire);
      const rim = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.2, 0.2, this.wheelWidth + 0.015, 14)),
        rimMaterial,
      );
      rim.rotation.z = Math.PI / 2;
      spinGroup.add(rim);
      const hub = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.055, 0.055, this.wheelWidth + 0.03, 8)),
        rimMaterial,
      );
      hub.rotation.z = Math.PI / 2;
      spinGroup.add(hub);
      const caliper = new THREE.Mesh(
        this.track(new THREE.BoxGeometry(0.05, 0.15, 0.1)),
        caliperMaterial,
      );
      caliper.position.set(outward * 0.135, -0.07, 0.09);
      steerGroup.add(caliper);
    } else {
      // Open tread + sidewall rings expose the deep-dish barrel, brake disc
      // and coloured caliper.
      const tread = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(this.wheelRadius, this.wheelRadius, this.wheelWidth, 26, 1, true)),
        tireMaterial,
      );
      tread.rotation.z = Math.PI / 2;
      spinGroup.add(tread);
      for (const sideSign of [-1, 1]) {
        const sidewall = new THREE.Mesh(
          this.track(new THREE.TorusGeometry(this.wheelRadius - 0.055, 0.055, 6, 24)),
          tireMaterial,
        );
        sidewall.rotation.y = Math.PI / 2;
        sidewall.position.x = sideSign * this.wheelWidth * 0.47;
        spinGroup.add(sidewall);
      }

      if (this.config.group === 'OFFROAD') {
        for (let treadIndex = 0; treadIndex < 16; treadIndex++) {
          const angle = (treadIndex / 16) * Math.PI * 2;
          const block = new THREE.Mesh(
            this.track(new THREE.BoxGeometry(0.052, 0.075, this.wheelWidth * 0.92)),
            tireMaterial,
          );
          block.position.set(
            0,
            Math.cos(angle) * (this.wheelRadius + 0.005),
            Math.sin(angle) * (this.wheelRadius + 0.005),
          );
          block.rotation.x = angle;
          spinGroup.add(block);
        }
      }

      const barrel = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.215, 0.215, 0.21, 24, 1, true)),
        this.material(
          new THREE.MeshStandardMaterial({
            color: '#222a34',
            metalness: 0.85,
            roughness: 0.42,
            side: THREE.DoubleSide,
          }),
        ),
      );
      barrel.rotation.z = Math.PI / 2;
      barrel.position.x = outward * 0.06;
      spinGroup.add(barrel);

      const rimRing = new THREE.Mesh(
        this.track(new THREE.TorusGeometry(0.242, 0.028, 6, 24)),
        rimMaterial,
      );
      rimRing.rotation.y = Math.PI / 2;
      rimRing.position.x = outward * this.wheelWidth * 0.57;
      spinGroup.add(rimRing);

      const accentRing = new THREE.Mesh(
        this.track(new THREE.TorusGeometry(0.216, 0.011, 6, 24)),
        this.accentMaterial,
      );
      accentRing.rotation.y = Math.PI / 2;
      accentRing.position.x = outward * 0.208;
      spinGroup.add(accentRing);

      if (this.wheelStyle === 'AERO_DISC') {
        const aeroDisc = new THREE.Mesh(
          this.track(new THREE.CylinderGeometry(0.212, 0.212, 0.018, 28)),
          rimMaterial,
        );
        aeroDisc.rotation.z = Math.PI / 2;
        aeroDisc.position.x = outward * 0.16;
        spinGroup.add(aeroDisc);
        const aeroLip = new THREE.Mesh(
          this.track(new THREE.TorusGeometry(0.18, 0.012, 6, 24)),
          this.accentMaterial,
        );
        aeroLip.rotation.y = Math.PI / 2;
        aeroLip.position.x = outward * 0.185;
        spinGroup.add(aeroLip);
        for (let i = 0; i < 5; i++) {
          const slot = new THREE.Mesh(
            this.track(new THREE.BoxGeometry(0.012, 0.055, 0.022)),
            tireMaterial,
          );
          slot.rotation.x = (i / 5) * Math.PI * 2;
          slot.position.set(outward * 0.19, 0.11, 0);
          spinGroup.add(slot);
        }
      } else {
        const spokeCount = this.wheelStyle === 'SPOKE_5' ? 5 : 10;
        const spokeGeometry = new THREE.BoxGeometry(0.023, 0.34, 0.026);
        this.geometries.push(spokeGeometry);
        for (let i = 0; i < spokeCount; i++) {
          const pivot = new THREE.Group();
          pivot.rotation.x = (i / spokeCount) * Math.PI * 2;
          const spoke = new THREE.Mesh(spokeGeometry, rimMaterial);
          spoke.position.set(0, 0.06, 0);
          pivot.add(spoke);
          pivot.position.x = outward * 0.105;
          spinGroup.add(pivot);
        }
      }
      const centerCap = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.073, 0.073, 0.012, 14)),
        this.accentMaterial,
      );
      centerCap.rotation.z = Math.PI / 2;
      centerCap.position.x = outward * 0.118;
      spinGroup.add(centerCap);

      const brakeDisc = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.17, 0.17, 0.025, 24)),
        discMaterial,
      );
      brakeDisc.rotation.z = Math.PI / 2;
      brakeDisc.position.x = outward * 0.02;
      spinGroup.add(brakeDisc);

      const hub = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.055, 0.055, 0.3, 10)),
        rimMaterial,
      );
      hub.rotation.z = Math.PI / 2;
      hub.position.x = outward * 0.05;
      spinGroup.add(hub);

      const caliper = new THREE.Mesh(
        this.track(new THREE.BoxGeometry(0.085, 0.18, 0.11)),
        caliperMaterial,
      );
      caliper.position.set(outward * 0.1, -0.07, 0.1);
      steerGroup.add(caliper);
    }

    this.group.add(steerGroup);
    this.wheelSpins.push(spinGroup);
    if (steering) {
      this.frontWheels.push(steerGroup);
    } else {
      this.rearWheels.push({ x, z });
    }
  }

  private applyGhostLook(): void {
    for (const material of this.materials) {
      material.transparent = true;
      material.opacity = 0.24;
      material.depthWrite = false;
      if (material instanceof THREE.MeshStandardMaterial) {
        material.emissive = new THREE.Color('#69f7ff');
        material.emissiveIntensity = 0.9;
        material.color = new THREE.Color('#0d2f3b');
      }
      if (material instanceof THREE.MeshBasicMaterial) {
        material.color = new THREE.Color('#69f7ff');
      }
    }
    this.underglowMaterial.opacity = 0.18;

    // A second, additive wireframe pass turns the translucent shell into a
    // readable hologram instead of a simple faded copy of the car.
    const wireMaterial = this.material(
      new THREE.LineBasicMaterial({
        color: '#77f8ff',
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const meshes: THREE.Mesh[] = [];
    this.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      if (!object.geometry) return;
      const material = object.material;
      if (material instanceof THREE.MeshBasicMaterial && material.map) return;
      object.geometry.computeBoundingSphere();
      if ((object.geometry.boundingSphere?.radius ?? 0) < 0.16) return;
      meshes.push(object);
    });
    for (const mesh of meshes) {
      const wireGeometry = this.track(new THREE.WireframeGeometry(mesh.geometry));
      const wires = new THREE.LineSegments(wireGeometry, wireMaterial);
      wires.position.copy(mesh.position);
      wires.quaternion.copy(mesh.quaternion);
      wires.scale.copy(mesh.scale);
      wires.renderOrder = 6;
      mesh.parent?.add(wires);
    }
  }

  resetEffects(): void {
    this.smoke?.reset();
    this.skid?.reset();
    this.nitroTrail?.reset();
  }

  setPaint(primaryColor: string, accentColor?: string): void {
    this.bodyMaterial.color.set(primaryColor);
    this.bodyMaterial.emissive.set(primaryColor);
    if (accentColor) {
      this.accentMaterial.color.set(accentColor);
      this.smoke?.setColor(accentColor);
      this.skid?.setColor(accentColor);
      for (const material of this.neonTrailMaterials) material.color.set(accentColor);
    }
  }

  setTransform(position: THREE.Vector3, heading: number, pitch: number): void {
    this.group.position.copy(position);
    this.group.rotation.y = heading;
    this.group.rotation.x = pitch;
  }

  update(dt: number, state: CarVisualState): void {
    const speed = state.speed;
    this.effectTime += dt;
    const braking = state.drifting || (state.throttle ?? 0) < -0.05;
    const brakeGlow = this.nightMode && braking;
    if (this.tailMaterial) {
      this.tailMaterial.color.set(brakeGlow ? '#ff5b78' : '#ff1e56');
    }
    if (this.tailCoreMaterial) {
      this.tailCoreMaterial.color.set(brakeGlow ? '#ffffff' : '#ffe6ef');
    }
    if (this.tailGlowMaterial) {
      this.tailGlowMaterial.opacity = brakeGlow ? 0.9 : 0.42;
    }
    if (this.tailGlowMesh) {
      this.tailGlowMesh.scale.set(brakeGlow ? 1.35 : 1, brakeGlow ? 1.25 : 1, 1);
    }
    if (this.policeRedMaterial && this.policeBlueMaterial) {
      const phase = Math.sin(this.effectTime * 15) > 0;
      this.policeRedMaterial.color.set(phase ? '#ff2038' : '#26020a');
      this.policeBlueMaterial.color.set(phase ? '#071d45' : '#2f8dff');
    }
    this.spin += (speed / this.wheelRadius) * dt;
    for (const spinGroup of this.wheelSpins) {
      spinGroup.rotation.x = this.spin;
    }
    const steerAngle = THREE.MathUtils.clamp(state.steer, -1, 1) * 0.44;
    for (const wheel of this.frontWheels) {
      wheel.rotation.y = THREE.MathUtils.lerp(wheel.rotation.y, steerAngle, 1 - Math.exp(-14 * dt));
    }

    const speedFactor = THREE.MathUtils.clamp(Math.abs(speed) / this.config.baseMaxSpeed, 0, 1.4);
    const targetLean =
      state.steer * 0.055 * speedFactor + (state.drifting ? state.steer * 0.035 : 0);
    this.lean = THREE.MathUtils.lerp(this.lean, targetLean, 1 - Math.exp(-8 * dt));
    this.bodyGroup.rotation.z = this.lean;
    this.bodyGroup.rotation.x = Math.sin(this.spin * 0.5) * 0.0015 * speedFactor;

    const glowTarget =
      this.underglowColor === 'NONE'
        ? 0
        : state.drifting || state.nitroActive || state.boosting
          ? 1
          : 0.55;
    this.underglowMaterial.opacity = THREE.MathUtils.lerp(
      this.underglowMaterial.opacity,
      this.ghost ? 0.2 : Math.min(1, glowTarget * this.underglowBoost),
      1 - Math.exp(-6 * dt),
    );

    const speedRatio = Math.min(1, Math.abs(speed) / Math.max(1, this.config.baseMaxSpeed));
    const baseFlame = Math.min(
      0.18,
      speedRatio * 0.09 + Math.max(0, state.throttle ?? 0) * 0.11 * speedRatio,
    );
    const flameIntensity = state.nitroActive ? 1 : state.boosting ? 0.72 : baseFlame;
    const stretch = state.nitroActive ? 1.55 : state.boosting ? 1.28 : 0.9;
    for (const flame of this.flames) {
      const flicker =
        0.84 + Math.sin(this.effectTime * 52 + flame.seed) * 0.1 + Math.random() * 0.06;
      const active = flameIntensity * flicker;
      flame.outer.visible = active > 0.04;
      flame.middle.visible = active > 0.1;
      flame.inner.visible = active > 0.18;
      if (!flame.outer.visible) continue;
      const outerScaleY = (0.32 + active * 1.02) * stretch;
      flame.outer.scale.set(0.58 + active * 0.42, outerScaleY, 0.58 + active * 0.42);
      flame.outer.position.z = flame.tipZ - 0.85 * outerScaleY;
      const midScaleY = (0.28 + active * 0.82) * stretch;
      flame.middle.scale.set(0.6 + active * 0.38, midScaleY, 0.6 + active * 0.38);
      flame.middle.position.z = flame.tipZ - 0.65 * midScaleY;
      const innerScaleY = (0.26 + active * 0.68) * stretch;
      flame.inner.scale.set(0.66 + active * 0.32, innerScaleY, 0.66 + active * 0.32);
      flame.inner.position.z = flame.tipZ - 0.475 * innerScaleY;
    }
    const glowScale = 0.1 + flameIntensity * 1.7;
    this.flameGlowMaterial.opacity = flameIntensity * 0.78;
    for (const glow of this.flameGlows) {
      glow.scale.set(glowScale, glowScale, 1);
      glow.visible = flameIntensity > 0.06;
    }

    if (this.neonTrailMeshes.length > 0) {
      const neonActive =
        !this.ghost && Math.abs(speed) > this.config.baseMaxSpeed * 0.55;
      const neonOpacity = neonActive ? 0.82 : 0;
      for (let i = 0; i < this.neonTrailMaterials.length; i++) {
        const material = this.neonTrailMaterials[i]!;
        material.opacity = THREE.MathUtils.lerp(
          material.opacity,
          neonOpacity,
          1 - Math.exp(-8 * dt),
        );
        const mesh = this.neonTrailMeshes[i]!;
        mesh.visible = material.opacity > 0.01;
        mesh.scale.y = 0.75 + Math.min(0.7, speedRatio * 0.65);
      }
    }

    if (this.nitroTrail && !this.ghost) {
      const trailStrength = state.nitroActive ? 1 : state.boosting ? 0.72 : 0;
      if (trailStrength > 0) {
        this.trailAccumulator += dt;
        while (this.trailAccumulator > 0.014) {
          this.trailAccumulator -= 0.014;
          const sinHeading = Math.sin(this.group.rotation.y);
          const cosHeading = Math.cos(this.group.rotation.y);
          for (let i = 0; i < this.exhaustTips.length; i++) {
            const tip = this.exhaustTips[i]!;
            const x =
              this.group.position.x + tip.x * cosHeading + tip.z * sinHeading;
            const z =
              this.group.position.z - tip.x * sinHeading + tip.z * cosHeading;
            this.nitroTrail.emit(
              x,
              this.group.position.y + tip.y,
              z,
              this.group.rotation.y,
              trailStrength,
              i % 2 === 0,
            );
          }
        }
      } else {
        this.trailAccumulator = 0;
      }
      this.nitroTrail.update(dt);
    }

    if (this.smoke && this.skid && !this.ghost) {
      const drifting = state.drifting && Math.abs(speed) > 5;
      if (drifting) {
        this.smokeAccumulator += dt;
        this.skidAccumulator += dt;
        const sinHeading = Math.sin(this.group.rotation.y);
        const cosHeading = Math.cos(this.group.rotation.y);
        while (this.smokeAccumulator > 0.02) {
          this.smokeAccumulator -= 0.02;
          for (const wheel of this.rearWheels) {
            const x = this.group.position.x + wheel.x * cosHeading + wheel.z * sinHeading;
            const z = this.group.position.z - wheel.x * sinHeading + wheel.z * cosHeading;
            this.smoke.emit(x, this.group.position.y + 0.2, z, 1);
            this.smoke.emit(x, this.group.position.y + 0.32, z, 0.75);
          }
        }
        const travelHeading = state.travelHeading ?? this.group.rotation.y;
        while (this.skidAccumulator > 0.025) {
          this.skidAccumulator -= 0.025;
          for (const wheel of this.rearWheels) {
            const x = this.group.position.x + wheel.x * cosHeading + wheel.z * sinHeading;
            const z = this.group.position.z - wheel.x * sinHeading + wheel.z * cosHeading;
            this.skid.add(
              x,
              this.group.position.y + 0.035,
              z,
              travelHeading,
              this.group.rotation.x,
            );
          }
        }
      } else {
        this.smokeAccumulator = 0;
        this.skidAccumulator = 0;
      }
      this.smoke.update(dt);
    }
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures) texture.dispose();
    this.smoke?.dispose();
    this.skid?.dispose();
    this.nitroTrail?.dispose();
    this.effectsRoot.clear();
    this.group.clear();
  }
}
