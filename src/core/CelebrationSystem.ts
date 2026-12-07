import * as THREE from 'three';

const MAX_PARTICLES = 3000;
const BURST_PARTICLES = 108;
const RIBBON_COUNT = 150;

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

function makeBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 256;
  const context = canvas.getContext('2d')!;
  const gradient = context.createLinearGradient(0, 256, 0, 0);
  gradient.addColorStop(0, 'rgba(255,255,255,0.92)');
  gradient.addColorStop(0.18, 'rgba(255,255,255,0.5)');
  gradient.addColorStop(0.62, 'rgba(255,255,255,0.14)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 32, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface PendingBurst {
  origin: THREE.Vector3;
  delay: number;
  color: string;
  wave: number;
}

interface VictoryBeam {
  group: THREE.Group;
  outer: THREE.MeshBasicMaterial;
  inner: THREE.MeshBasicMaterial;
  shaft: THREE.MeshBasicMaterial;
  phase: number;
  baseTilt: number;
}

/**
 * P1 celebration: three waves of high aerial fireworks, four sweeping
 * volumetric gold/cyan searchlights and foreground gold ribbons.
 */
export class CelebrationSystem {
  readonly object: THREE.Points;
  readonly spotlights = new THREE.Group();
  readonly ribbons: THREE.InstancedMesh;

  private readonly scene: THREE.Scene;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly velocities = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly lives = new Float32Array(MAX_PARTICLES);
  private readonly pending: PendingBurst[] = [];
  private readonly ribbonPositions = new Float32Array(RIBBON_COUNT * 3);
  private readonly ribbonVelocities = new Float32Array(RIBBON_COUNT * 3);
  private readonly ribbonRotations = new Float32Array(RIBBON_COUNT * 3);
  private readonly ribbonSpins = new Float32Array(RIBBON_COUNT * 3);
  private readonly ribbonLives = new Float32Array(RIBBON_COUNT);
  private readonly ribbonScale = new Float32Array(RIBBON_COUNT);
  private readonly ribbonDummy = new THREE.Object3D();
  private readonly beams: VictoryBeam[] = [];
  private readonly beamTexture: THREE.CanvasTexture;
  private readonly ribbonMaterial: THREE.MeshBasicMaterial;
  private cursor = 0;
  private time = 0;
  private active = false;
  private showUntil = 0;
  private color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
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
      size: 1.5,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      toneMapped: false,
    });
    this.object = new THREE.Points(this.geometry, this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 7;
    this.object.visible = false;
    scene.add(this.object);

    // Volumetric searchlights use additive cone shells with a vertical fade.
    this.beamTexture = makeBeamTexture();
    this.spotlights.name = 'victory-searchlights';
    this.spotlights.visible = false;
    scene.add(this.spotlights);
    const beamColors = ['#ffd36a', '#68f7ff', '#ffd36a', '#68f7ff'];
    for (let i = 0; i < 4; i++) {
      const group = new THREE.Group();
      const outerMaterial = new THREE.MeshBasicMaterial({
        color: beamColors[i],
        map: this.beamTexture,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const innerMaterial = new THREE.MeshBasicMaterial({
        color: beamColors[i],
        map: this.beamTexture,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const outerGeometry = new THREE.ConeGeometry(7.4, 44, 28, 2, true);
      outerGeometry.rotateX(Math.PI);
      const innerGeometry = new THREE.ConeGeometry(2.2, 44, 20, 2, true);
      innerGeometry.rotateX(Math.PI);
      const outer = new THREE.Mesh(outerGeometry, outerMaterial);
      outer.position.y = 22;
      const inner = new THREE.Mesh(innerGeometry, innerMaterial);
      inner.position.y = 22;
      // A slim additive shaft keeps the moving searchlight readable even when
      // the cone's narrow base is near the bottom of the frame.
      const shaftMaterial = new THREE.MeshBasicMaterial({
        color: beamColors[i],
        map: this.beamTexture,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const shaftGeometry = new THREE.CylinderGeometry(0.55, 1.5, 44, 16, 1, true);
      const shaft = new THREE.Mesh(shaftGeometry, shaftMaterial);
      shaft.position.y = 22;
      group.add(outer, inner, shaft);
      group.visible = false;
      this.spotlights.add(group);
      this.beams.push({
        group,
        outer: outerMaterial,
        inner: innerMaterial,
        shaft: shaftMaterial,
        phase: i * 1.55,
        baseTilt: i % 2 === 0 ? 0.18 : -0.16,
      });
    }

    const ribbonGeometry = new THREE.PlaneGeometry(0.22, 0.055);
    this.ribbonMaterial = new THREE.MeshBasicMaterial({
      color: '#ffd36a',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      toneMapped: false,
    });
    this.ribbons = new THREE.InstancedMesh(ribbonGeometry, this.ribbonMaterial, RIBBON_COUNT);
    this.ribbons.name = 'victory-gold-ribbons';
    this.ribbons.frustumCulled = false;
    this.ribbons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.ribbons.visible = false;
    scene.add(this.ribbons);
    const hidden = new THREE.Object3D();
    hidden.scale.set(0.0001, 0.0001, 0.0001);
    hidden.updateMatrix();
    const gold = new THREE.Color('#ffd36a');
    const lightGold = new THREE.Color('#fff1b8');
    for (let i = 0; i < RIBBON_COUNT; i++) {
      this.ribbons.setMatrixAt(i, hidden.matrix);
      this.ribbons.setColorAt(i, i % 4 === 0 ? lightGold : gold);
    }
    this.ribbons.instanceMatrix.needsUpdate = true;
    if (this.ribbons.instanceColor) this.ribbons.instanceColor.needsUpdate = true;
  }

  trigger(origins: THREE.Vector3[], foreground?: THREE.Vector3): void {
    this.reset();
    this.pending.length = 0;
    const waves: string[][] = [
      ['#ffd36a', '#7cf8ff', '#fff8e7', '#ffb547'],
      ['#ff3cac', '#7b61ff', '#33e7ff', '#ffd36a'],
      ['#fff7dc', '#ffcf5a', '#ff5a3c', '#5dfff0'],
    ];
    const usable = origins.slice(0, 5);
    if (foreground) usable.unshift(foreground.clone());
    for (let wave = 0; wave < 3; wave++) {
      const palette = waves[wave]!;
      const waveDelay = wave * 1.12;
      for (let i = 0; i < usable.length; i++) {
        this.pending.push({
          origin: usable[i]!,
          delay: waveDelay + 0.08 + i * 0.085,
          color: palette[(i + wave * 2) % palette.length]!,
          wave,
        });
      }
    }

    // Searchlights rise from four points around the finish straight.
    const beamCenter = foreground ?? usable[0];
    for (let i = 0; i < this.beams.length; i++) {
      const beam = this.beams[i]!;
      if (!beamCenter) {
        beam.group.visible = false;
        continue;
      }
      const angle = (i / this.beams.length) * Math.PI * 2 + 0.55;
      beam.group.position.set(
        beamCenter.x + Math.cos(angle) * 9.6,
        beamCenter.y - 0.12,
        beamCenter.z + Math.sin(angle) * 9.6,
      );
      beam.group.rotation.set(beam.baseTilt, i * 1.2, 0);
      beam.group.visible = true;
    }
    this.spotlights.visible = this.beams.some((beam) => beam.group.visible);

    // Foreground ribbons surround the finish car so they read even in the
    // tight orbit camera.
    const center = foreground ?? usable[0] ?? new THREE.Vector3();
    this.ribbonPositions.fill(9999);
    this.ribbonLives.fill(0);
    for (let i = 0; i < RIBBON_COUNT; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 0.9 + Math.random() * 2.9;
      this.ribbonPositions[i * 3] = center.x + Math.cos(angle) * radius;
      this.ribbonPositions[i * 3 + 1] = center.y + 3.3 + Math.random() * 3.8;
      this.ribbonPositions[i * 3 + 2] = center.z + Math.sin(angle) * radius;
      this.ribbonVelocities[i * 3] = (Math.random() - 0.5) * 0.4;
      this.ribbonVelocities[i * 3 + 1] = -0.8 - Math.random() * 1.3;
      this.ribbonVelocities[i * 3 + 2] = (Math.random() - 0.5) * 0.4;
      this.ribbonRotations[i * 3] = Math.random() * Math.PI;
      this.ribbonRotations[i * 3 + 1] = Math.random() * Math.PI;
      this.ribbonRotations[i * 3 + 2] = Math.random() * Math.PI;
      this.ribbonSpins[i * 3] = (Math.random() - 0.5) * 2.2;
      this.ribbonSpins[i * 3 + 1] = (Math.random() - 0.5) * 1.7;
      this.ribbonSpins[i * 3 + 2] = (Math.random() - 0.5) * 1.4;
      this.ribbonScale[i] = 0.65 + Math.random() * 0.9;
      this.ribbonLives[i] = 3.4 + Math.random() * 1.2;
    }
    this.ribbons.visible = true;

    this.active = true;
    this.time = 0;
    this.showUntil = 3.9;
    this.object.visible = true;
    for (const beam of this.beams) {
      beam.outer.opacity = 0.14;
      beam.inner.opacity = 0.34;
      beam.shaft.opacity = 0.32;
    }
  }

  update(dt: number): void {
    if (!this.active) return;
    this.time += dt;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const burst = this.pending[i]!;
      if (this.time >= burst.delay) {
        this.spawnBurst(burst.origin, burst.color, burst.wave);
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

    const showBeams = this.time < this.showUntil + 0.35;
    this.spotlights.visible = showBeams && this.beams.some((beam) => beam.group.visible);
    if (showBeams) {
      for (let i = 0; i < this.beams.length; i++) {
        const beam = this.beams[i]!;
        beam.group.rotation.z =
          Math.sin(this.time * 0.62 + beam.phase) * 0.52 + beam.baseTilt;
        beam.group.rotation.x =
          Math.cos(this.time * 0.47 + beam.phase * 0.8) * 0.32 + 0.12;
        const pulse = 0.82 + 0.18 * Math.sin(this.time * 2.2 + i);
        beam.outer.opacity = 0.14 * pulse;
        beam.inner.opacity = 0.34 * pulse;
        beam.shaft.opacity = 0.32 * pulse;
      }
    }

    this.updateRibbons(dt);
    if (this.time > 5.4 && !alive && this.pending.length === 0) {
      this.active = false;
      this.object.visible = false;
      this.spotlights.visible = false;
      this.ribbons.visible = false;
    }
  }

  reset(): void {
    this.active = false;
    this.pending.length = 0;
    this.lives.fill(0);
    this.positions.fill(9999);
    this.geometry.getAttribute('position').needsUpdate = true;
    this.object.visible = false;
    this.spotlights.visible = false;
    this.ribbons.visible = false;
    this.ribbonLives.fill(0);
    this.ribbonPositions.fill(9999);
    const hidden = new THREE.Object3D();
    hidden.scale.set(0.0001, 0.0001, 0.0001);
    hidden.updateMatrix();
    for (let i = 0; i < RIBBON_COUNT; i++) this.ribbons.setMatrixAt(i, hidden.matrix);
    this.ribbons.instanceMatrix.needsUpdate = true;
    for (const beam of this.beams) beam.group.visible = false;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
    this.spotlights.removeFromParent();
    for (const beam of this.beams) {
      for (const child of beam.group.children) {
        if (child instanceof THREE.Mesh) child.geometry.dispose();
      }
      beam.outer.dispose();
      beam.inner.dispose();
      beam.shaft.dispose();
    }
    this.beamTexture.dispose();
    this.ribbons.removeFromParent();
    this.ribbons.geometry.dispose();
    this.ribbonMaterial.dispose();
    this.scene.remove(this.spotlights, this.ribbons);
  }

  private updateRibbons(dt: number): void {
    let active = false;
    for (let i = 0; i < RIBBON_COUNT; i++) {
      if (this.ribbonLives[i]! <= 0) continue;
      active = true;
      this.ribbonLives[i] = Math.max(0, this.ribbonLives[i]! - dt);
      if (this.ribbonLives[i]! <= 0) {
        this.ribbonDummy.position.set(0, 9999, 0);
        this.ribbonDummy.scale.set(0.0001, 0.0001, 0.0001);
        this.ribbonDummy.updateMatrix();
        this.ribbons.setMatrixAt(i, this.ribbonDummy.matrix);
        continue;
      }
      const phase = this.ribbonRotations[i * 3 + 1]!;
      this.ribbonPositions[i * 3] +=
        (this.ribbonVelocities[i * 3]! + Math.sin(phase + this.time * 1.7) * 0.22) * dt;
      this.ribbonPositions[i * 3 + 1] += this.ribbonVelocities[i * 3 + 1]! * dt;
      this.ribbonPositions[i * 3 + 2] +=
        (this.ribbonVelocities[i * 3 + 2]! + Math.cos(phase + this.time * 1.3) * 0.22) * dt;
      for (let axis = 0; axis < 3; axis++) {
        this.ribbonRotations[i * 3 + axis]! += this.ribbonSpins[i * 3 + axis]! * dt;
      }
      this.ribbonDummy.position.set(
        this.ribbonPositions[i * 3]!,
        this.ribbonPositions[i * 3 + 1]!,
        this.ribbonPositions[i * 3 + 2]!,
      );
      this.ribbonDummy.rotation.set(
        this.ribbonRotations[i * 3]!,
        this.ribbonRotations[i * 3 + 1]!,
        this.ribbonRotations[i * 3 + 2]!,
      );
      const scale = this.ribbonScale[i]!;
      this.ribbonDummy.scale.set(scale, scale, 1);
      this.ribbonDummy.updateMatrix();
      this.ribbons.setMatrixAt(i, this.ribbonDummy.matrix);
    }
    if (active) this.ribbons.instanceMatrix.needsUpdate = true;
    else this.ribbons.visible = false;
  }

  private spawnBurst(origin: THREE.Vector3, color: string, wave: number): void {
    this.color.set(color);
    const center = origin.clone();
    const spread = 14 + wave * 4;
    center.x += (Math.random() - 0.5) * spread;
    center.z += (Math.random() - 0.5) * spread;
    center.y += 10 + wave * 2.8 + Math.random() * 6.5;
    for (let n = 0; n < BURST_PARTICLES; n++) {
      const slot = this.cursor++ % MAX_PARTICLES;
      const theta = Math.random() * Math.PI * 2;
      const cosPhi = Math.random() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const speed = 4.8 + Math.random() * (10 + wave);
      this.positions[slot * 3] = center.x;
      this.positions[slot * 3 + 1] = center.y;
      this.positions[slot * 3 + 2] = center.z;
      this.velocities[slot * 3] = Math.cos(theta) * sinPhi * speed;
      this.velocities[slot * 3 + 1] = cosPhi * speed * 0.82 + 2.3;
      this.velocities[slot * 3 + 2] = Math.sin(theta) * sinPhi * speed;
      this.lives[slot] = 2.0 + Math.random() * 2.1;
      const shade = 0.82 + Math.random() * 0.18;
      this.colors[slot * 3] = this.color.r * shade;
      this.colors[slot * 3 + 1] = this.color.g * shade;
      this.colors[slot * 3 + 2] = this.color.b * shade;
    }
    this.geometry.getAttribute('position').needsUpdate = true;
    this.geometry.getAttribute('color').needsUpdate = true;
  }
}
