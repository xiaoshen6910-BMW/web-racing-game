import * as THREE from 'three';

const MAX_PARTICLES = 1600;
const BURST_PARTICLES = 80;

function makeSparkTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(32, 32, 1, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.2, 'rgba(255,255,255,0.95)');
  gradient.addColorStop(0.55, 'rgba(255,255,255,0.3)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * High-altitude fireworks for a P1 / gold finish. A single additive Points
 * draw call carries every burst and its ballistic sparks.
 */
export class CelebrationSystem {
  readonly object: THREE.Points;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly velocities = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly lives = new Float32Array(MAX_PARTICLES);
  private readonly pending: {
    origin: THREE.Vector3;
    delay: number;
    color: string;
  }[] = [];
  private cursor = 0;
  private time = 0;
  private active = false;
  private color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.positions.fill(9999);
    this.geometry = new THREE.BufferGeometry();
    const positionAttribute = new THREE.BufferAttribute(this.positions, 3);
    positionAttribute.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', positionAttribute);
    const colorAttribute = new THREE.BufferAttribute(this.colors, 3);
    colorAttribute.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('color', colorAttribute);
    this.material = new THREE.PointsMaterial({
      map: makeSparkTexture(),
      size: 0.92,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      toneMapped: false,
    });
    this.object = new THREE.Points(this.geometry, this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 6;
    this.object.visible = false;
    scene.add(this.object);
  }

  trigger(origins: THREE.Vector3[]): void {
    this.reset();
    this.pending.length = 0;
    const palette = ['#ff2a85', '#00e5ff', '#ffcf5a', '#b06bff', '#f8fbff', '#ff5a3c'];
    const usable = origins.slice(0, 8);
    for (let i = 0; i < usable.length; i++) {
      const origin = usable[i]!;
      this.pending.push({
        origin,
        delay: 0.1 + i * 0.13,
        color: palette[i % palette.length]!,
      });
      this.pending.push({
        origin,
        delay: 0.48 + i * 0.15,
        color: palette[(i + 2) % palette.length]!,
      });
    }
    this.active = true;
    this.time = 0;
    this.object.visible = true;
  }

  update(dt: number): void {
    if (!this.active) return;
    this.time += dt;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const burst = this.pending[i]!;
      if (this.time >= burst.delay) {
        this.spawnBurst(burst.origin, burst.color);
        this.pending.splice(i, 1);
      }
    }

    let alive = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.lives[i]! <= 0) continue;
      this.lives[i] = Math.max(0, this.lives[i]! - dt);
      if (this.lives[i]! <= 0) {
        this.positions[i * 3 + 1] = 9999;
        continue;
      }
      alive = true;
      this.velocities[i * 3 + 1] -= 8.4 * dt;
      this.positions[i * 3] += this.velocities[i * 3]! * dt;
      this.positions[i * 3 + 1] += this.velocities[i * 3 + 1]! * dt;
      this.positions[i * 3 + 2] += this.velocities[i * 3 + 2]! * dt;
    }
    this.geometry.getAttribute('position').needsUpdate = true;
    if (!alive && this.pending.length === 0 && this.time > 3.8) {
      this.active = false;
      this.object.visible = false;
    }
  }

  reset(): void {
    this.active = false;
    this.pending.length = 0;
    this.lives.fill(0);
    this.positions.fill(9999);
    this.geometry.getAttribute('position').needsUpdate = true;
    this.object.visible = false;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }

  private spawnBurst(origin: THREE.Vector3, color: string): void {
    this.color.set(color);
    const center = origin.clone();
    center.x += (Math.random() - 0.5) * 24;
    center.z += (Math.random() - 0.5) * 24;
    center.y += 7 + Math.random() * 16;
    for (let n = 0; n < BURST_PARTICLES; n++) {
      const slot = this.cursor++ % MAX_PARTICLES;
      const theta = Math.random() * Math.PI * 2;
      const cosPhi = Math.random() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const speed = 4.5 + Math.random() * 8.5;
      this.positions[slot * 3] = center.x;
      this.positions[slot * 3 + 1] = center.y;
      this.positions[slot * 3 + 2] = center.z;
      this.velocities[slot * 3] = Math.cos(theta) * sinPhi * speed;
      this.velocities[slot * 3 + 1] = cosPhi * speed * 0.75 + 2;
      this.velocities[slot * 3 + 2] = Math.sin(theta) * sinPhi * speed;
      this.lives[slot] = 1.5 + Math.random() * 1.8;
      const shade = 0.82 + Math.random() * 0.18;
      this.colors[slot * 3] = this.color.r * shade;
      this.colors[slot * 3 + 1] = this.color.g * shade;
      this.colors[slot * 3 + 2] = this.color.b * shade;
    }
    this.geometry.getAttribute('position').needsUpdate = true;
    this.geometry.getAttribute('color').needsUpdate = true;
  }
}
