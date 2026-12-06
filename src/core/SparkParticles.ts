import * as THREE from 'three';

/**
 * Pooled orange/yellow contact sparks for car-to-car and guard-rail hits.
 * All geometry and texture data is generated at runtime.
 */
export class SparkParticles {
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
  private readonly max = 360;
  private cursor = 0;

  constructor() {
    this.positions = new Float32Array(this.max * 3);
    this.velocities = new Float32Array(this.max * 3);
    this.lives = new Float32Array(this.max);
    this.maxLives = new Float32Array(this.max);
    this.sizes = new Float32Array(this.max);
    this.alphas = new Float32Array(this.max);
    this.colors = new Float32Array(this.max * 3);
    this.texture = makeSparkTexture();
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
          gl_PointSize = aSize * (560.0 / max(1.0, -mv.z));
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
      // Contact sparks are a short arcade overlay; letting them read over the
      // rear bodywork makes rear-end impacts legible from the chase camera.
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
  }

  emit(point: THREE.Vector3, normal: THREE.Vector3, intensity: number): void {
    const strength = Math.max(0.15, Math.min(1, intensity));
    const count = Math.round(14 + strength * 26);
    for (let i = 0; i < count; i++) {
      const index = this.cursor % this.max;
      this.cursor++;
      const i3 = index * 3;
      this.positions[i3] = point.x + (Math.random() - 0.5) * 0.45;
      this.positions[i3 + 1] = point.y + (Math.random() - 0.5) * 0.35;
      this.positions[i3 + 2] = point.z + (Math.random() - 0.5) * 0.45;
      const scatter = 2.4 + Math.random() * 6.5 * strength;
      const tangents = [
        -normal.z * (Math.random() - 0.5),
        0,
        normal.x * (Math.random() - 0.5),
      ];
      this.velocities[i3] = normal.x * scatter + tangents[0]! * 8;
      this.velocities[i3 + 1] = 2.6 + Math.random() * 7.4 * strength;
      this.velocities[i3 + 2] = normal.z * scatter + tangents[2]! * 8;
      const life = 0.22 + Math.random() * 0.55;
      this.lives[index] = life;
      this.maxLives[index] = life;
      this.sizes[index] = 0.1 + Math.random() * 0.24;
      this.alphas[index] = 0.8 + Math.random() * 0.2;
      const palette = Math.random();
      const color =
        palette < 0.45
          ? new THREE.Color('#ffd166')
          : palette < 0.8
            ? new THREE.Color('#ff8a1f')
            : new THREE.Color('#fff7d6');
      this.colors[i3] = color.r;
      this.colors[i3 + 1] = color.g;
      this.colors[i3 + 2] = color.b;
    }
    (this.geometry.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
  }

  update(dt: number): void {
    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    const size = this.geometry.attributes.aSize as THREE.BufferAttribute;
    const alpha = this.geometry.attributes.aAlpha as THREE.BufferAttribute;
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
      this.velocities[i3 + 1]! -= 16 * dt;
      this.velocities[i3]! *= 0.97;
      this.velocities[i3 + 2]! *= 0.97;
      const t = this.lives[i]! / this.maxLives[i]!;
      this.alphas[i] = t * 0.95;
      this.sizes[i]! += dt * 0.16;
    }
    pos.needsUpdate = true;
    size.needsUpdate = true;
    alpha.needsUpdate = true;
  }

  clear(): void {
    this.lives.fill(0);
    this.alphas.fill(0);
    (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

function makeSparkTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.28, 'rgba(255,230,150,0.95)');
  gradient.addColorStop(0.62, 'rgba(255,130,30,0.42)');
  gradient.addColorStop(1, 'rgba(255,90,20,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
