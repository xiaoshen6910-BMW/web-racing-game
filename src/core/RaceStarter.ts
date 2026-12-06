import * as THREE from 'three';
import type { TrackView } from './TrackBuilder';
import type { RacePhase } from './RaceManager';

function smoothstep(value: number, min: number, max: number): number {
  const t = THREE.MathUtils.clamp((value - min) / Math.max(1e-5, max - min), 0, 1);
  return t * t * (3 - 2 * t);
}

function makeFlagTexture(neonColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 288;
  const context = canvas.getContext('2d')!;
  const base = new THREE.Color(neonColor);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  const alternate = hsl.h > 0.82 || hsl.h < 0.08 ? '#21e6ff' : '#ff244f';
  const primary = `#${base.getHexString()}`;
  context.fillStyle = '#08080c';
  context.fillRect(0, 0, 512, 288);
  const cellsX = 8;
  const cellsY = 5;
  const cellW = 512 / cellsX;
  const cellH = 288 / cellsY;
  for (let y = 0; y < cellsY; y++) {
    for (let x = 0; x < cellsX; x++) {
      if ((x + y) % 2 === 0) {
        context.fillStyle = primary;
        context.globalAlpha = 0.9;
      } else if ((x * 3 + y * 5) % 7 === 0) {
        context.fillStyle = alternate;
        context.globalAlpha = 0.85;
      } else {
        context.globalAlpha = 0;
      }
      if (context.globalAlpha > 0) {
        context.fillRect(x * cellW + 3, y * cellH + 3, cellW - 6, cellH - 6);
      }
    }
  }
  context.globalAlpha = 1;
  context.strokeStyle = primary;
  context.lineWidth = 14;
  context.shadowColor = primary;
  context.shadowBlur = 26;
  context.strokeRect(7, 7, 498, 274);
  context.shadowBlur = 0;
  context.fillStyle = '#f6fbff';
  context.textAlign = 'center';
  context.font = "900 54px 'Arial Black', Impact, sans-serif";
  context.fillText('NEON', 256, 135);
  context.font = "700 28px ui-monospace, 'Courier New', monospace";
  context.fillStyle = primary;
  context.fillText('START // 发车', 256, 180);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  return texture;
}

function makeGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.28, 'rgba(255,255,255,0.7)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Procedural grid-girl ceremony. A low-poly figure raises the start flag,
 * holds the pose through 3-2-1 and snaps it down on GO.
 */
export class RaceStarter {
  readonly group = new THREE.Group();
  readonly trail: THREE.Points;

  private readonly scene: THREE.Scene;
  private readonly materials: THREE.Material[] = [];
  private readonly materialBaseOpacity: number[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly basePosition: THREE.Vector3;
  private readonly retreatDirection: THREE.Vector3;
  private readonly torso = new THREE.Group();
  private readonly rightShoulder = new THREE.Group();
  private readonly leftShoulder = new THREE.Group();
  private readonly leftElbow = new THREE.Group();
  private readonly rightElbow = new THREE.Group();
  private readonly flagGroup = new THREE.Group();
  private readonly flagMesh: THREE.Mesh;
  private readonly flagBasePositions: Float32Array;
  private readonly flagPositionsAttribute: THREE.BufferAttribute;
  private readonly flagTip = new THREE.Object3D();
  private readonly trailPositions = new Float32Array(84 * 3);
  private readonly trailAttribute: THREE.BufferAttribute;
  private readonly trailMaterial: THREE.PointsMaterial;
  private readonly flagTipWorld = new THREE.Vector3();
  private readonly time = { value: 0 };
  private pulse = 0;
  private goSignaled = false;
  private goTime = 0;
  private fade = 1;
  private active = false;
  private finished = false;

  constructor(scene: THREE.Scene, trackView: TrackView, neonColor: string) {
    this.scene = scene;
    const frame = trackView.path.frameAt(0.004);
    const half = trackView.path.halfWidth;
    const lateral = half + 3.6;
    this.basePosition = frame.position
      .clone()
      .addScaledVector(frame.flatTangent, 5.5)
      .addScaledVector(frame.right, lateral);
    this.basePosition.y += lateral * Math.tan(frame.bank) - 0.42;
    this.retreatDirection = frame.right.clone();
    const face = frame.flatTangent
      .clone()
      .multiplyScalar(0.28)
      .addScaledVector(frame.right, 0.92)
      .normalize();
    this.group.position.copy(this.basePosition);
    this.group.rotation.y = Math.atan2(face.x, face.z);
    this.group.add(this.torso);
    this.torso.position.y = 1.0;
    this.group.visible = false;

    const suit = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#f2eee8',
        metalness: 0.08,
        roughness: 0.38,
        clearcoat: 0.28,
        clearcoatRoughness: 0.2,
      }),
    );
    const suitDark = this.material(
      new THREE.MeshStandardMaterial({ color: '#11131a', roughness: 0.45, metalness: 0.2 }),
    );
    const skin = this.material(
      new THREE.MeshStandardMaterial({ color: '#e7b697', roughness: 0.7 }),
    );
    const boots = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#08090d',
        metalness: 0.45,
        roughness: 0.34,
        clearcoat: 0.4,
      }),
    );
    const hair = this.material(
      new THREE.MeshStandardMaterial({ color: '#211522', roughness: 0.8 }),
    );
    const neon = this.material(
      new THREE.MeshBasicMaterial({ color: neonColor, toneMapped: false }),
    );
    const goggle = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#03070a',
        metalness: 0.6,
        roughness: 0.08,
        clearcoat: 1,
        envMapIntensity: 1.8,
      }),
    );

    // Long racing boots and fitted trousers.
    for (const side of [-1, 1] as const) {
      this.cylinder(0.068, 0.082, 0.45, 6, suit, side * 0.12, 0.7, 0, this.group);
      this.cylinder(0.062, 0.072, 0.34, 6, suit, side * 0.12, 0.33, 0, this.group);
      this.cylinder(0.085, 0.105, 0.31, 6, boots, side * 0.12, 0.17, 0.02, this.group);
      this.box(0.13, 0.07, 0.27, side * 0.12, 0.035, 0.11, boots, this.group);
      this.box(0.035, 0.22, 0.02, side * 0.195, 0.19, 0.12, neon, this.group);
      this.box(0.22, 0.06, 0.18, side * 0.12, 0.95, 0, suitDark, this.group);
    }

    // Cropped white jacket with neon trim, waist belt and shoulder panels.
    this.cylinder(0.2, 0.29, 0.17, 6, suitDark, 0, 0.0, 0, this.torso);
    this.cylinder(0.19, 0.27, 0.48, 7, suit, 0, 0.28, 0, this.torso);
    this.box(0.29, 0.045, 0.18, 0, 0.04, 0, neon, this.torso);
    this.box(0.035, 0.34, 0.02, 0, 0.3, 0.155, neon, this.torso);
    this.box(0.42, 0.035, 0.12, 0, 0.46, 0, suit, this.torso);
    for (const side of [-1, 1] as const) {
      this.box(0.08, 0.25, 0.12, side * 0.245, 0.3, 0, suit, this.torso);
    }
    this.cylinder(0.058, 0.07, 0.12, 7, skin, 0, 0.57, 0, this.torso);

    // Head, high ponytail and cyber goggles.
    const head = this.icosahedron(0.145, suit, false);
    head.material = skin;
    head.position.set(0, 0.7, 0.01);
    head.scale.set(0.92, 1.08, 0.88);
    this.torso.add(head);
    const hairCap = this.icosahedron(0.158, hair, false);
    hairCap.position.set(0, 0.725, -0.03);
    hairCap.scale.set(1, 0.95, 0.8);
    this.torso.add(hairCap);
    const ponytail = new THREE.Group();
    ponytail.position.set(0, 0.82, -0.1);
    const tailA = this.cylinder(0.055, 0.1, 0.42, 6, hair, 0, -0.18, -0.08, ponytail);
    tailA.rotation.x = -0.35;
    const tailB = this.icosahedron(0.1, hair, false);
    tailB.position.set(0, -0.37, -0.17);
    tailB.scale.set(0.8, 1.5, 0.7);
    ponytail.add(tailB);
    const tie = this.cylinder(0.055, 0.055, 0.055, 8, neon, 0, 0, 0, ponytail);
    tie.rotation.z = Math.PI / 2;
    this.torso.add(ponytail);
    this.box(0.27, 0.052, 0.035, 0, 0.73, 0.145, goggle, this.torso);
    this.box(0.235, 0.027, 0.02, 0, 0.73, 0.166, neon, this.torso);
    for (const side of [-1, 1] as const) {
      this.box(0.04, 0.04, 0.2, side * 0.13, 0.73, 0.05, goggle, this.torso);
    }

    // Left arm: hand resting on the hip, then lifted toward the pole on "1".
    this.leftShoulder.position.set(-0.25, 0.39, 0);
    this.leftShoulder.rotation.set(-0.12, 0, -0.38);
    this.torso.add(this.leftShoulder);
    this.cylinder(0.052, 0.062, 0.3, 6, suit, 0, -0.15, 0, this.leftShoulder);
    this.leftElbow.position.y = -0.3;
    this.leftElbow.rotation.x = -1.05;
    this.leftShoulder.add(this.leftElbow);
    this.cylinder(0.045, 0.052, 0.26, 6, suit, 0, -0.13, 0, this.leftElbow);
    const leftHand = this.icosahedron(0.055, skin, false);
    leftHand.position.set(0, -0.28, 0);
    this.leftElbow.add(leftHand);

    // Right arm and flag rig.
    this.rightShoulder.position.set(0.25, 0.39, 0);
    this.rightShoulder.rotation.set(-2.48, 0.08, 0.12);
    this.torso.add(this.rightShoulder);
    this.cylinder(0.052, 0.062, 0.3, 6, suit, 0, -0.15, 0, this.rightShoulder);
    this.rightElbow.position.y = -0.3;
    this.rightShoulder.add(this.rightElbow);
    this.cylinder(0.045, 0.052, 0.26, 6, suit, 0, -0.13, 0, this.rightElbow);
    const rightHand = new THREE.Group();
    rightHand.position.y = -0.28;
    const hand = this.icosahedron(0.058, skin, false);
    rightHand.add(hand);
    this.rightElbow.add(rightHand);

    this.flagGroup.position.set(0.015, -0.02, 0);
    rightHand.add(this.flagGroup);
    this.cylinder(0.018, 0.024, 1.9, 6, suitDark, 0, -0.95, 0, this.flagGroup);
    this.cylinder(0.035, 0.035, 0.06, 8, neon, 0, 0.02, 0, this.flagGroup);
    const flagGeometry = this.flagGeometryFor();
    const flagTexture = this.texture(makeFlagTexture(neonColor));
    const flagMaterial = this.material(
      new THREE.MeshBasicMaterial({
        map: flagTexture,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 1,
        toneMapped: false,
      }),
    );
    this.flagMesh = new THREE.Mesh(flagGeometry, flagMaterial);
    this.flagMesh.frustumCulled = false;
    this.flagGroup.add(this.flagMesh);
    this.flagBasePositions = new Float32Array(
      (flagGeometry.getAttribute('position') as THREE.BufferAttribute).array,
    );
    this.flagPositionsAttribute = flagGeometry.getAttribute('position') as THREE.BufferAttribute;
    this.flagTip.position.set(1.15, -1.3, 0);
    this.flagGroup.add(this.flagTip);
    const flagEdgeGeometry = this.geometry(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0.01, -1.72, 0.005),
        new THREE.Vector3(1.16, -1.72, 0.005),
        new THREE.Vector3(1.16, -1.17, 0.005),
        new THREE.Vector3(0.01, -1.17, 0.005),
        new THREE.Vector3(0.01, -1.72, 0.005),
      ]),
    );
    const flagEdgeMaterial = this.material(
      new THREE.LineBasicMaterial({
        color: neonColor,
        transparent: true,
        opacity: 0.9,
        toneMapped: false,
      }),
    );
    this.flagGroup.add(new THREE.Line(flagEdgeGeometry, flagEdgeMaterial));

    // Glowing flag-swipe trail.
    this.trailPositions.fill(9999);
    const trailGeometry = this.geometry(new THREE.BufferGeometry());
    this.trailAttribute = new THREE.BufferAttribute(this.trailPositions, 3);
    this.trailAttribute.setUsage(THREE.DynamicDrawUsage);
    trailGeometry.setAttribute('position', this.trailAttribute);
    trailGeometry.setDrawRange(0, 0);
    this.trailMaterial = this.material(
      new THREE.PointsMaterial({
        map: this.texture(makeGlowTexture()),
        color: neonColor,
        size: 0.32,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
        toneMapped: false,
      }),
    );
    this.trail = new THREE.Points(trailGeometry, this.trailMaterial);
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 5;
    this.trail.visible = false;

    for (const material of this.materials) {
      material.transparent = true;
      this.materialBaseOpacity.push(material.opacity);
    }
    this.scene.add(this.group, this.trail);
  }

  get cameraWeight(): number {
    if (!this.active || this.finished) return 0;
    if (!this.goSignaled) return 1;
    return 1 - smoothstep(this.time.value - this.goTime, 0, 0.65);
  }

  get cameraFocusPoint(): THREE.Vector3 {
    return this.group.localToWorld(new THREE.Vector3(0, 1.1, 0));
  }

  get done(): boolean {
    return this.finished;
  }

  play(): void {
    this.time.value = 0;
    this.pulse = 0;
    this.goSignaled = false;
    this.goTime = 0;
    this.fade = 1;
    this.active = true;
    this.finished = false;
    this.group.position.copy(this.basePosition);
    this.group.visible = true;
    this.trail.visible = false;
    this.trailMaterial.opacity = 0;
    this.trailGeometryReset();
    this.torso.rotation.set(0, 0, 0);
    this.rightShoulder.rotation.set(-2.48, 0.08, 0.12);
    this.leftShoulder.rotation.set(-0.12, 0, -0.38);
    this.leftElbow.rotation.x = -1.05;
    for (let i = 0; i < this.materials.length; i++) {
      this.materials[i]!.opacity = this.materialBaseOpacity[i]!;
    }
  }

  update(dt: number, phase: RacePhase): void {
    if (!this.active) return;
    this.time.value += dt;
    const time = this.time.value;

    if (phase === 'COUNTDOWN') {
      const high = smoothstep(time, 0, 0.42);
      const sway = Math.sin(time * 4.1) * high;
      this.torso.rotation.z = sway * 0.035;
      this.torso.rotation.x = 0.015 + sway * 0.01;
      this.rightShoulder.rotation.x = -2.48 + sway * 0.055;
      this.rightShoulder.rotation.z = 0.12 + sway * 0.035;
      if (time > 1.8) {
        const twoHands = smoothstep(time, 1.8, 2.35);
        this.leftShoulder.rotation.x = THREE.MathUtils.lerp(-0.12, -2.13, twoHands);
        this.leftShoulder.rotation.z = THREE.MathUtils.lerp(-0.38, 0.34, twoHands);
        this.leftElbow.rotation.x = THREE.MathUtils.lerp(-1.05, -0.18, twoHands);
        this.torso.rotation.x = THREE.MathUtils.lerp(this.torso.rotation.x, 0.1, twoHands);
      } else {
        this.leftShoulder.rotation.x = -0.12;
        this.leftShoulder.rotation.z = -0.38;
        this.leftElbow.rotation.x = -1.05;
      }
      this.waveFlag(time, 0.09 + Math.abs(sway) * 0.03);
      this.pulse = 0;
      return;
    }
    if (phase !== 'RACING') return;
    if (!this.goSignaled) {
      this.goSignaled = true;
      this.goTime = time;
      this.trail.visible = true;
      this.trailGeometryReset();
    }
    const since = time - this.goTime;
    const swing = smoothstep(since, 0, 0.34);
    const recovery = smoothstep(since, 0.34, 0.7);
    this.rightShoulder.rotation.x = THREE.MathUtils.lerp(-2.48, 0.36, swing);
    this.rightShoulder.rotation.z = THREE.MathUtils.lerp(0.12, -0.24, swing);
    this.torso.rotation.x = THREE.MathUtils.lerp(0.1, 0.22, swing);
    this.torso.rotation.z = Math.sin(since * 8) * (1 - recovery) * 0.05;
    this.leftShoulder.rotation.x = THREE.MathUtils.lerp(-2.13, 0.25, swing);
    this.leftShoulder.rotation.z = THREE.MathUtils.lerp(0.34, -0.2, swing);
    this.waveFlag(time, 0.2 * (1 - swing) + 0.05);
    this.emitTrail(since);
    if (since > 0.86) {
      this.fade = Math.max(0, 1 - (since - 0.86) / 0.8);
      this.group.position.copy(this.basePosition).addScaledVector(
        this.retreatDirection,
        Math.min(1.7, (since - 0.86) * 2.2),
      );
      for (let i = 0; i < this.materials.length; i++) {
        this.materials[i]!.opacity = this.materialBaseOpacity[i]! * this.fade;
      }
      this.trailMaterial.opacity = Math.max(0, this.trailMaterial.opacity - dt * 2.6);
      if (this.fade <= 0) {
        this.finished = true;
        this.active = false;
        this.group.visible = false;
        this.trail.visible = false;
      }
    }
  }

  private waveFlag(time: number, amplitude: number): void {
    const attribute = this.flagPositionsAttribute;
    const base = this.flagBasePositions;
    for (let i = 0; i < attribute.count; i++) {
      const x = base[i * 3]!;
      const y = base[i * 3 + 1]!;
      const z = base[i * 3 + 2]!;
      const u = THREE.MathUtils.clamp(x / 1.15, 0, 1);
      const v = THREE.MathUtils.clamp((y + 1.72) / 0.55, 0, 1);
      attribute.setXYZ(
        i,
        x,
        y + Math.sin(time * 5.6 - x * 2.4 + y * 1.8) * amplitude * 0.18 * u,
        z +
          Math.sin(time * 7.2 - x * 4.1 + y * 1.2) * amplitude * u +
          Math.sin(time * 4.3 + v * 3.1) * amplitude * 0.22,
      );
    }
    attribute.needsUpdate = true;
  }

  private emitTrail(since: number): void {
    if (since > 0.56) {
      this.trailMaterial.opacity = Math.max(0, 0.85 * (1 - (since - 0.56) / 0.4));
      return;
    }
    this.pulse += 1;
    if (this.pulse % 2 !== 0) return;
    this.flagGroup.updateWorldMatrix(true, true);
    this.flagTip.getWorldPosition(this.flagTipWorld);
    const index = Math.floor(since * 140) % 84;
    const attr = this.trailAttribute;
    for (let k = 0; k < 2; k++) {
      const slot = (index * 2 + k) % 84;
      attr.setXYZ(
        slot,
        this.flagTipWorld.x + (Math.random() - 0.5) * 0.1,
        this.flagTipWorld.y + (Math.random() - 0.5) * 0.1,
        this.flagTipWorld.z + (Math.random() - 0.5) * 0.1,
      );
    }
    attr.needsUpdate = true;
    (this.trail.geometry as THREE.BufferGeometry).setDrawRange(0, 84);
    this.trailMaterial.opacity = 0.85;
    this.trail.visible = true;
  }

  private trailGeometryReset(): void {
    this.trailPositions.fill(9999);
    this.trailAttribute.needsUpdate = true;
    (this.trail.geometry as THREE.BufferGeometry).setDrawRange(0, 0);
  }

  private flagGeometryFor(): THREE.BufferGeometry {
    const cols = 10;
    const rows = 5;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let row = 0; row <= rows; row++) {
      const v = row / rows;
      for (let col = 0; col <= cols; col++) {
        const u = col / cols;
        positions.push(u * 1.15, -1.72 + v * 0.55, 0);
        uvs.push(u, v);
      }
    }
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const index = row * (cols + 1) + col;
        indices.push(index, index + 1, index + cols + 1);
        indices.push(index + 1, index + cols + 2, index + cols + 1);
      }
    }
    const geometry = this.geometry(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }

  private material<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  private texture<T extends THREE.Texture>(texture: T): T {
    this.textures.push(texture);
    return texture;
  }

  private geometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  private cylinder(
    top: number,
    bottom: number,
    height: number,
    segments: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    parent: THREE.Object3D,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      this.geometry(new THREE.CylinderGeometry(top, bottom, height, segments)),
      material,
    );
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private box(
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    parent: THREE.Object3D,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.geometry(new THREE.BoxGeometry(width, height, depth)), material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private icosahedron(radius: number, material: THREE.Material, flat: boolean): THREE.Mesh {
    const geometry = this.geometry(new THREE.IcosahedronGeometry(radius, 1));
    if (flat) geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, material);
  }

  dispose(): void {
    this.scene.remove(this.group, this.trail);
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures) texture.dispose();
    this.group.clear();
    this.active = false;
    this.finished = true;
  }
}
