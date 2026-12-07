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
  canvas.height = 320;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#050609';
  context.fillRect(0, 0, 512, 320);

  // Classic black / white finish flag, lit by a thin gold-and-neon frame.
  const cols = 8;
  const rows = 5;
  const cellW = 512 / cols;
  const cellH = 320 / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      context.fillStyle = (row + col) % 2 === 0 ? '#f5f2e9' : '#07080b';
      context.fillRect(col * cellW, row * cellH, cellW + 1, cellH + 1);
    }
  }

  const glow = new THREE.Color(neonColor);
  context.globalAlpha = 0.22;
  context.fillStyle = '#ffd36a';
  context.fillRect(0, 0, 512, 320);
  context.globalAlpha = 1;
  context.strokeStyle = '#ffd36a';
  context.lineWidth = 10;
  context.shadowColor = `#${glow.getHexString()}`;
  context.shadowBlur = 24;
  context.strokeRect(8, 8, 496, 304);
  context.shadowBlur = 0;
  context.strokeStyle = `#${glow.getHexString()}`;
  context.lineWidth = 3;
  context.strokeRect(18, 18, 476, 284);

  // A dark band keeps the lettering readable over the checkerboard.
  context.fillStyle = 'rgba(4, 6, 10, 0.82)';
  context.fillRect(54, 112, 404, 96);
  context.strokeStyle = 'rgba(255, 211, 106, 0.7)';
  context.lineWidth = 2;
  context.strokeRect(54, 112, 404, 96);
  context.fillStyle = '#f8f5ec';
  context.textAlign = 'center';
  context.font = "900 58px 'Arial Black', Impact, sans-serif";
  context.fillText('START', 256, 174);
  context.fillStyle = '#ffd36a';
  context.font = "700 24px ui-monospace, 'Courier New', monospace";
  context.fillText('NEON VELOCITY // 发车', 256, 202);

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
  const gradient = context.createRadialGradient(32, 32, 1, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.24, 'rgba(255,255,255,0.8)');
  gradient.addColorStop(0.6, 'rgba(255,255,255,0.22)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Anime-styled procedural grid girl. The body is a smooth LatheGeometry
 * silhouette, the face is a Canvas decal, and all hair locks are TubeGeometry.
 * Her entire rig is articulated: hips -> knees, shoulders -> elbows -> wrists.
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
  private readonly baseYaw: number;

  private readonly hips = new THREE.Group();
  private readonly spine = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly leftHip = new THREE.Group();
  private readonly rightHip = new THREE.Group();
  private readonly leftKnee = new THREE.Group();
  private readonly rightKnee = new THREE.Group();
  private readonly leftShoulder = new THREE.Group();
  private readonly rightShoulder = new THREE.Group();
  private readonly leftElbow = new THREE.Group();
  private readonly rightElbow = new THREE.Group();
  private readonly leftWrist = new THREE.Group();
  private readonly rightWrist = new THREE.Group();

  private readonly flagGroup = new THREE.Group();
  private readonly flagMesh: THREE.Mesh;
  private readonly flagBasePositions: Float32Array;
  private readonly flagPositionsAttribute: THREE.BufferAttribute;
  private readonly flagTip = new THREE.Object3D();
  private readonly trailPositions = new Float32Array(96 * 3);
  private readonly trailColors = new Float32Array(96 * 3);
  private readonly trailAttribute: THREE.BufferAttribute;
  private readonly trailColorAttribute: THREE.BufferAttribute;
  private readonly trailMaterial: THREE.PointsMaterial;
  private readonly flagTipWorld = new THREE.Vector3();
  private readonly time = { value: 0 };
  private trailPulse = 0;
  private goSignaled = false;
  private goTime = 0;
  private fade = 1;
  private active = false;
  private finished = false;

  constructor(scene: THREE.Scene, trackView: TrackView, neonColor: string) {
    this.scene = scene;
    const frame = trackView.path.frameAt(0.004);
    const half = trackView.path.halfWidth;
    // Stand just inside the striped shoulder on the side opposite the player's
    // grid slot. The player starts on negative lateral, while the AI grid is
    // capped at +/-5 m, so this leaves a completely clear launch corridor.
    const lateral = half - 0.65;
    this.basePosition = frame.position
      .clone()
      .addScaledVector(frame.flatTangent, 6.15)
      .addScaledVector(frame.right, lateral);
    this.basePosition.y += lateral * Math.tan(frame.bank) + 0.02;
    const face = frame.flatTangent.clone().normalize();
    // Face back down the grid toward the player's chase camera.
    this.baseYaw = Math.atan2(face.x, face.z) + Math.PI;
    this.group.position.copy(this.basePosition);
    this.group.rotation.y = this.baseYaw;
    this.group.visible = false;

    const suit = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#eef3f8',
        emissive: '#263442',
        emissiveIntensity: 0.22,
        metalness: 0.06,
        roughness: 0.34,
        clearcoat: 0.35,
        clearcoatRoughness: 0.22,
      }),
    );
    const suitShadow = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#171922',
        metalness: 0.28,
        roughness: 0.42,
        clearcoat: 0.25,
      }),
    );
    const boot = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#090a10',
        metalness: 0.45,
        roughness: 0.3,
        clearcoat: 0.55,
        clearcoatRoughness: 0.18,
      }),
    );
    const skin = this.material(
      new THREE.MeshStandardMaterial({
        color: '#f7d1b8',
        emissive: '#3b211a',
        emissiveIntensity: 0.18,
        roughness: 0.58,
        metalness: 0,
      }),
    );
    const hair = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#e7c47e',
        emissive: '#5b4018',
        emissiveIntensity: 0.24,
        metalness: 0.2,
        roughness: 0.32,
        clearcoat: 0.35,
        clearcoatRoughness: 0.2,
      }),
    );
    const hairLight = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#f5dda6',
        emissive: '#6a4c1e',
        emissiveIntensity: 0.22,
        metalness: 0.15,
        roughness: 0.28,
      }),
    );
    const neutral = this.material(
      new THREE.MeshBasicMaterial({
        color: neonColor,
        toneMapped: false,
      }),
    );
    const gold = this.material(
      new THREE.MeshStandardMaterial({
        color: '#ffd36a',
        metalness: 0.72,
        roughness: 0.23,
      }),
    );
    const glove = this.material(
      new THREE.MeshPhysicalMaterial({
        color: '#171922',
        metalness: 0.32,
        roughness: 0.28,
        clearcoat: 0.4,
      }),
    );
    const headMaterial = this.material(
      new THREE.MeshBasicMaterial({
        map: this.texture(makeAnimeHeadTexture()),
        toneMapped: false,
      }),
    );

    this.group.add(this.hips);
    this.hips.position.y = 0.98;
    this.hips.add(this.spine);
    this.spine.add(this.headGroup);

    // --- Legs: lathed thighs with tall, over-the-knee boots -----------------
    for (const side of [-1, 1] as const) {
      const hip = side < 0 ? this.leftHip : this.rightHip;
      const knee = side < 0 ? this.leftKnee : this.rightKnee;
      hip.position.set(side * 0.115, -0.015, 0);
      this.hips.add(hip);
      this.lathe(
        [
          [0.085, 0],
          [0.112, -0.1],
          [0.121, -0.23],
          [0.101, -0.36],
          [0.079, -0.46],
          [0.073, -0.485],
        ],
        18,
        suit,
        hip,
      ).scale.z = 0.94;
      this.sphere(0.067, suit, hip, 0, -0.485, 0);
      knee.position.y = -0.475;
      hip.add(knee);
      this.lathe(
        [
          [0.093, 0.02],
          [0.101, -0.08],
          [0.089, -0.23],
          [0.066, -0.38],
          [0.058, -0.455],
        ],
        18,
        boot,
        knee,
      ).scale.z = 0.93;
      this.torus(0.097, 0.011, gold, knee, 0, -0.005, 0, Math.PI / 2);
      const foot = this.sphere(0.082, boot, knee, 0, -0.47, 0.064);
      foot.scale.set(0.86, 0.5, 1.5);
      const bootLine = this.tube(
        [
          new THREE.Vector3(0.018, 0.015, 0.085),
          new THREE.Vector3(0.028, -0.16, 0.075),
          new THREE.Vector3(0.018, -0.34, 0.055),
        ],
        0.006,
        neutral,
        knee,
        6,
      );
      bootLine.renderOrder = 2;
    }

    // Fitted dark shorts / undersuit peeking below the white jacket.
    this.lathe(
      [
        [0.16, 0.075],
        [0.188, 0.005],
        [0.184, -0.065],
        [0.165, -0.12],
      ],
      20,
      suitShadow,
      this.hips,
    ).scale.z = 0.76;

    // Short white jacket skirt with a gold hem, layered over the dark shorts.
    const skirt = this.lathe(
      [
        [0.163, 0.085],
        [0.198, 0.035],
        [0.216, -0.045],
        [0.202, -0.135],
      ],
      22,
      suit,
      this.hips,
    );
    skirt.scale.z = 0.8;
    this.torus(0.207, 0.009, gold, this.hips, 0, -0.128, 0, Math.PI / 2);
    this.torus(0.162, 0.011, neutral, this.hips, 0, 0.082, 0, Math.PI / 2);

    // --- Smooth lathed torso, jacket seams and gold hardware ---------------
    const torso = this.lathe(
      [
        [0.155, 0.05],
        [0.172, 0.0],
        [0.137, 0.115],
        [0.145, 0.185],
        [0.178, 0.275],
        [0.202, 0.345],
        [0.188, 0.415],
        [0.118, 0.49],
      ],
      24,
      suit,
      this.spine,
    );
    torso.scale.z = 0.72;
    this.sphere(0.065, suit, this.spine, -0.185, 0.425, 0).scale.set(1, 0.8, 0.9);
    this.sphere(0.065, suit, this.spine, 0.185, 0.425, 0).scale.set(1, 0.8, 0.9);
    this.torus(0.147, 0.012, gold, this.spine, 0, 0.125, 0, Math.PI / 2);
    this.torus(0.074, 0.014, neutral, this.spine, 0, 0.49, 0, Math.PI / 2);
    this.tube(
      [
        new THREE.Vector3(0, 0.13, 0.119),
        new THREE.Vector3(0, 0.23, 0.133),
        new THREE.Vector3(0, 0.34, 0.145),
        new THREE.Vector3(0, 0.455, 0.09),
      ],
      0.0055,
      neutral,
      this.spine,
      6,
    );
    for (const side of [-1, 1] as const) {
      this.tube(
        [
          new THREE.Vector3(side * 0.1, 0.1, 0.1),
          new THREE.Vector3(side * 0.137, 0.23, 0.098),
          new THREE.Vector3(side * 0.153, 0.36, 0.09),
          new THREE.Vector3(side * 0.1, 0.44, 0.065),
        ],
        0.0045,
        neutral,
        this.spine,
        6,
      );
    }
    // Small jacket zipper pull.
    this.sphere(0.018, gold, this.spine, 0, 0.18, 0.152);

    // Two slim dark harness straps break up the white suit silhouette.
    for (const side of [-1, 1] as const) {
      this.tube(
        [
          new THREE.Vector3(side * 0.09, 0.44, 0.075),
          new THREE.Vector3(side * 0.12, 0.35, 0.13),
          new THREE.Vector3(side * 0.065, 0.23, 0.142),
          new THREE.Vector3(side * 0.11, 0.13, 0.12),
        ],
        0.009,
        suitShadow,
        this.spine,
        6,
      );
    }

    // --- Neck and hand-painted anime head ---------------------------------
    this.lathe(
      [
        [0.054, 0.49],
        [0.052, 0.56],
        [0.058, 0.61],
      ],
      14,
      skin,
      this.spine,
    );
    this.headGroup.position.set(0, 0.655, 0.012);
    const head = this.sphere(0.148, headMaterial, this.headGroup, 0, 0, 0, 32, 24);
    head.scale.set(0.94, 1.05, 0.91);
    // The equirectangular face is painted at the texture centre (+X UV);
    // rotate the skull so it lands on the character's +Z face.
    head.rotation.y = -Math.PI / 2;

    // Hair volume wraps the back of the skull, leaving the painted face clear.
    const hairVolume = this.sphere(0.162, hair, this.headGroup, 0, 0.012, -0.055, 24, 18);
    hairVolume.scale.set(1.03, 1.05, 0.99);

    // Bangs and two loose face-framing locks.
    this.tube(
      [
        new THREE.Vector3(-0.02, 0.148, 0.1),
        new THREE.Vector3(-0.09, 0.125, 0.126),
        new THREE.Vector3(-0.128, 0.055, 0.13),
        new THREE.Vector3(-0.125, -0.005, 0.115),
      ],
      0.019,
      hair,
      this.headGroup,
      8,
    );
    this.tube(
      [
        new THREE.Vector3(0.035, 0.15, 0.1),
        new THREE.Vector3(0.1, 0.12, 0.12),
        new THREE.Vector3(0.128, 0.035, 0.118),
        new THREE.Vector3(0.112, -0.04, 0.1),
      ],
      0.021,
      hair,
      this.headGroup,
      8,
    );
    this.tube(
      [
        new THREE.Vector3(-0.02, 0.155, 0.08),
        new THREE.Vector3(0.0, 0.12, 0.145),
        new THREE.Vector3(0.012, 0.055, 0.145),
        new THREE.Vector3(-0.005, 0.005, 0.13),
      ],
      0.014,
      hairLight,
      this.headGroup,
      7,
    );
    this.tube(
      [
        new THREE.Vector3(-0.145, 0.04, 0.04),
        new THREE.Vector3(-0.16, -0.06, 0.06),
        new THREE.Vector3(-0.14, -0.17, 0.02),
      ],
      0.024,
      hair,
      this.headGroup,
      7,
    );
    this.tube(
      [
        new THREE.Vector3(0.145, 0.04, 0.04),
        new THREE.Vector3(0.16, -0.06, 0.06),
        new THREE.Vector3(0.14, -0.17, 0.02),
      ],
      0.024,
      hair,
      this.headGroup,
      7,
    );

    // High ponytail: one thick sweep and two thinner silk strands.
    const tie = this.torus(0.047, 0.012, gold, this.headGroup, 0, 0.16, -0.075, 0.3);
    tie.rotation.z = 0.4;
    this.tube(
      [
        new THREE.Vector3(0, 0.16, -0.08),
        new THREE.Vector3(0.0, 0.245, -0.16),
        new THREE.Vector3(-0.03, 0.27, -0.29),
        new THREE.Vector3(-0.005, 0.15, -0.39),
        new THREE.Vector3(0.035, -0.015, -0.41),
      ],
      0.048,
      hair,
      this.headGroup,
      9,
    );
    this.tube(
      [
        new THREE.Vector3(0.045, 0.15, -0.075),
        new THREE.Vector3(0.115, 0.215, -0.15),
        new THREE.Vector3(0.1, 0.2, -0.275),
        new THREE.Vector3(0.13, 0.06, -0.345),
      ],
      0.024,
      hairLight,
      this.headGroup,
      7,
    );
    this.tube(
      [
        new THREE.Vector3(-0.04, 0.15, -0.075),
        new THREE.Vector3(-0.105, 0.2, -0.15),
        new THREE.Vector3(-0.09, 0.17, -0.28),
        new THREE.Vector3(-0.12, 0.03, -0.34),
      ],
      0.021,
      hair,
      this.headGroup,
      7,
    );

    // Cyber earrings, deliberately clear of the face.
    this.torus(0.025, 0.005, neutral, this.headGroup, -0.145, -0.015, 0.03, Math.PI / 2);
    this.torus(0.025, 0.005, gold, this.headGroup, 0.145, -0.015, 0.03, Math.PI / 2);

    // --- Articulated arms --------------------------------------------------
    this.leftShoulder.position.set(-0.195, 0.415, 0);
    this.rightShoulder.position.set(0.195, 0.415, 0);
    this.spine.add(this.leftShoulder, this.rightShoulder);
    for (const side of [-1, 1] as const) {
      const shoulder = side < 0 ? this.leftShoulder : this.rightShoulder;
      const elbow = side < 0 ? this.leftElbow : this.rightElbow;
      const wrist = side < 0 ? this.leftWrist : this.rightWrist;
      this.lathe(
        [
          [0.059, 0],
          [0.058, -0.08],
          [0.049, -0.2],
          [0.041, -0.27],
        ],
        14,
        suit,
        shoulder,
      );
      elbow.position.y = -0.275;
      shoulder.add(elbow);
      this.sphere(0.043, suit, elbow, 0, 0, 0);
      this.lathe(
        [
          [0.043, 0],
          [0.041, -0.08],
          [0.034, -0.18],
          [0.032, -0.245],
        ],
        14,
        suit,
        elbow,
      );
      wrist.position.y = -0.25;
      elbow.add(wrist);
      this.torus(0.036, 0.008, gold, wrist, 0, 0.008, 0, 0);
      const hand = this.sphere(0.041, glove, wrist, 0, -0.035, 0.012);
      hand.scale.set(0.82, 1.18, 0.9);
      this.torus(0.043, 0.009, gold, wrist, 0, -0.002, 0, Math.PI / 2);
    }

    // --- Flag held in the right hand --------------------------------------
    this.rightWrist.add(this.flagGroup);
    this.flagGroup.position.set(0.01, -0.035, 0.012);
    const pole = new THREE.Mesh(
      this.geometry(new THREE.CylinderGeometry(0.014, 0.019, 2.02, 8)),
      this.material(
        new THREE.MeshPhysicalMaterial({
          color: '#d9dde2',
          metalness: 0.8,
          roughness: 0.24,
        }),
      ),
    );
    pole.position.y = -0.94;
    this.flagGroup.add(pole);
    this.torus(0.028, 0.008, gold, this.flagGroup, 0, -0.03, 0, Math.PI / 2);
    this.sphere(0.03, gold, this.flagGroup, 0, 0.02, 0);

    const flagGeometry = this.flagGeometryFor();
    const flagMaterial = this.material(
      new THREE.MeshBasicMaterial({
        map: this.texture(makeFlagTexture(neonColor)),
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
    this.flagTip.position.set(1.32, -1.82, 0);
    this.flagGroup.add(this.flagTip);
    this.flagGroup.add(
      new THREE.Line(
        this.geometry(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0.012, -1.835, 0.006),
            new THREE.Vector3(1.33, -1.835, 0.006),
            new THREE.Vector3(1.33, -1.065, 0.006),
            new THREE.Vector3(0.012, -1.065, 0.006),
            new THREE.Vector3(0.012, -1.835, 0.006),
          ]),
        ),
        this.material(
          new THREE.LineBasicMaterial({
            color: '#ffd36a',
            transparent: true,
            opacity: 0.9,
            toneMapped: false,
          }),
        ),
      ),
    );

    // --- Cyan / gold flag trail -------------------------------------------
    this.trailPositions.fill(9999);
    const trailGeometry = this.geometry(new THREE.BufferGeometry());
    this.trailAttribute = new THREE.BufferAttribute(this.trailPositions, 3);
    this.trailAttribute.setUsage(THREE.DynamicDrawUsage);
    this.trailColorAttribute = new THREE.BufferAttribute(this.trailColors, 3);
    this.trailColorAttribute.setUsage(THREE.DynamicDrawUsage);
    trailGeometry.setAttribute('position', this.trailAttribute);
    trailGeometry.setAttribute('color', this.trailColorAttribute);
    trailGeometry.setDrawRange(0, 0);
    this.trailMaterial = this.material(
      new THREE.PointsMaterial({
        map: this.texture(makeGlowTexture()),
        vertexColors: true,
        size: 0.4,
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
    return 1 - smoothstep(this.time.value - this.goTime, 0, 0.62);
  }

  get cameraFocusPoint(): THREE.Vector3 {
    return this.group.localToWorld(new THREE.Vector3(0, 1.08, 0));
  }

  get done(): boolean {
    return this.finished;
  }

  play(): void {
    this.time.value = 0;
    this.trailPulse = 0;
    this.goSignaled = false;
    this.goTime = 0;
    this.fade = 1;
    this.active = true;
    this.finished = false;
    this.group.position.copy(this.basePosition);
    this.group.rotation.set(0, this.baseYaw, 0);
    this.group.visible = true;
    this.trail.visible = false;
    this.trailMaterial.opacity = 0;
    this.trailGeometryReset();
    this.hips.position.y = 0.98;
    this.spine.rotation.set(0.02, 0, 0);
    this.headGroup.rotation.set(0, 0, 0);
    this.leftHip.rotation.set(0, 0, 0);
    this.rightHip.rotation.set(0, 0, 0);
    this.leftKnee.rotation.set(0, 0, 0);
    this.rightKnee.rotation.set(0, 0, 0);
    this.leftShoulder.rotation.set(-0.06, 0, -0.35);
    this.leftElbow.rotation.set(-1.02, 0, 0);
    this.rightShoulder.rotation.set(-2.38, 0.04, 0.12);
    this.rightElbow.rotation.set(-0.25, 0, 0);
    this.leftWrist.rotation.set(0, 0, 0);
    this.rightWrist.rotation.set(0.12, 0, 0);
    for (let i = 0; i < this.materials.length; i++) {
      this.materials[i]!.opacity = this.materialBaseOpacity[i]!;
    }
  }

  update(dt: number, phase: RacePhase): void {
    if (!this.active) return;
    this.time.value += dt;
    const time = this.time.value;

    if (phase === 'COUNTDOWN') {
      this.applyCountdownPose(time);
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
    const swing = smoothstep(since, 0, 0.3);
    const recover = smoothstep(since, 0.3, 0.82);
    const cheer = smoothstep(since, 0.6, 1.05);
    const stance = 1 - smoothstep(since, 0.06, 0.48);
    const wave = Math.sin((time - this.goTime) * 8.4);

    // The decisive diagonal flag sweep, then the flag returns overhead.
    const rightSwingX = THREE.MathUtils.lerp(-2.38, 0.55, swing);
    this.rightShoulder.rotation.x = THREE.MathUtils.lerp(rightSwingX, -2.34, recover);
    this.rightShoulder.rotation.z =
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.12, -0.3, swing), 0.1, recover) +
      wave * 0.025 * cheer;
    this.rightElbow.rotation.x =
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.25, -0.48, swing), -0.24, recover);
    this.rightWrist.rotation.x =
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.12, -0.15, swing), 0.12, recover);

    // The free hand drops out of the two-hand pose and waves the grid away.
    const leftSwingX = THREE.MathUtils.lerp(-2.18, 0.4, swing);
    this.leftShoulder.rotation.x =
      THREE.MathUtils.lerp(leftSwingX, -1.42, recover) + wave * 0.08 * cheer;
    this.leftShoulder.rotation.z =
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.28, -0.32, swing), 0.28, recover) +
      wave * 0.26 * cheer;
    this.leftElbow.rotation.x =
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.38, -0.58, swing), -0.72, recover);
    this.leftElbow.rotation.z = wave * 0.34 * cheer;
    this.leftWrist.rotation.z = wave * 0.5 * cheer;
    this.leftWrist.rotation.x = Math.sin((time - this.goTime) * 8.4 + 0.7) * 0.14 * cheer;

    this.spine.rotation.x = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(0.09, 0.3, swing),
      0.025,
      recover,
    );
    this.spine.rotation.y = -0.22 * swing * (1 - recover);
    this.spine.rotation.z = -0.12 * swing * (1 - recover);
    this.headGroup.rotation.z = Math.sin(time * 3.1) * 0.035 * cheer;
    this.headGroup.rotation.y = Math.sin(time * 2.2) * 0.045 * cheer;

    // Straighten out of the countdown crouch and stay planted at the shoulder.
    this.hips.position.y = 0.98 - 0.105 * stance;
    this.leftHip.rotation.x = -0.22 * stance;
    this.rightHip.rotation.x = -0.22 * stance;
    this.leftKnee.rotation.x = 0.46 * stance;
    this.rightKnee.rotation.x = 0.46 * stance;

    this.waveFlag(time, 0.07 + 0.17 * (1 - recover) + Math.abs(wave) * 0.018 * cheer);
    this.emitTrail(since);
    this.group.position.copy(this.basePosition);
    this.group.rotation.y = this.baseYaw;

    // Hold the cheer while the pack clears the line, then dissolve in place.
    if (since > 1.5) {
      this.fade = Math.max(0, 1 - (since - 1.5) / 0.8);
      for (let i = 0; i < this.materials.length; i++) {
        this.materials[i]!.opacity = this.materialBaseOpacity[i]! * this.fade;
      }
      this.trailMaterial.opacity = Math.max(0, this.trailMaterial.opacity - dt * 3);
      if (this.fade <= 0) {
        this.finished = true;
        this.active = false;
        this.group.visible = false;
        this.trail.visible = false;
      }
    } else if (since > 0.85) {
      this.trailMaterial.opacity = Math.max(0, this.trailMaterial.opacity - dt * 4);
    }
  }

  private applyCountdownPose(time: number): void {
    const sway = Math.sin(time * 3.4);
    const crouch = smoothstep(time, 0.85, 2.25);
    const twoHands = smoothstep(time, 1.35, 1.95);
    const swayAmount = 0.035 + crouch * 0.025;

    this.spine.rotation.x = 0.02 + crouch * 0.07 + Math.abs(sway) * 0.008;
    this.spine.rotation.y = sway * 0.025;
    this.spine.rotation.z = sway * swayAmount;
    this.headGroup.rotation.z = -sway * 0.035;
    this.headGroup.rotation.y = sway * 0.04;

    this.hips.position.y = 0.98 - 0.025 - crouch * 0.105;
    this.leftHip.rotation.x = -0.22 * crouch;
    this.rightHip.rotation.x = -0.22 * crouch;
    this.leftKnee.rotation.x = 0.46 * crouch;
    this.rightKnee.rotation.x = 0.46 * crouch;

    this.rightShoulder.rotation.x = -2.38 + sway * 0.045;
    this.rightShoulder.rotation.z = 0.12 + sway * 0.035;
    this.rightElbow.rotation.x = -0.25 - crouch * 0.08;
    this.rightWrist.rotation.x = 0.12;

    this.leftShoulder.rotation.x = THREE.MathUtils.lerp(-0.06, -2.18, twoHands);
    this.leftShoulder.rotation.z = THREE.MathUtils.lerp(-0.35, 0.28, twoHands);
    this.leftElbow.rotation.x = THREE.MathUtils.lerp(-1.02, -0.38, twoHands);
    this.leftWrist.rotation.x = 0;

    this.waveFlag(time, 0.075 + crouch * 0.07 + Math.abs(sway) * 0.025);
    this.trailMaterial.opacity = Math.max(0, this.trailMaterial.opacity - 0.04);
  }

  private waveFlag(time: number, amplitude: number): void {
    const attribute = this.flagPositionsAttribute;
    const base = this.flagBasePositions;
    for (let i = 0; i < attribute.count; i++) {
      const x = base[i * 3]!;
      const y = base[i * 3 + 1]!;
      const z = base[i * 3 + 2]!;
      const u = THREE.MathUtils.clamp(x / 1.32, 0, 1);
      const v = THREE.MathUtils.clamp((y + 1.84) / 0.77, 0, 1);
      attribute.setXYZ(
        i,
        x,
        y + Math.sin(time * 5.1 - x * 2.1 + y * 1.6) * amplitude * 0.22 * u,
        z +
          Math.sin(time * 7.4 - x * 3.8 + y * 1.1) * amplitude * u +
          Math.sin(time * 4.1 + v * 2.9) * amplitude * 0.18,
      );
    }
    attribute.needsUpdate = true;
  }

  private emitTrail(since: number): void {
    if (since > 0.62) {
      this.trailMaterial.opacity = Math.max(0, 0.9 * (1 - (since - 0.62) / 0.38));
      return;
    }
    this.trailPulse += 1;
    if (this.trailPulse % 2 !== 0) return;
    this.flagGroup.updateWorldMatrix(true, true);
    this.flagTip.getWorldPosition(this.flagTipWorld);
    const index = Math.floor(since * 170) % 48;
    const attr = this.trailAttribute;
    const colorAttr = this.trailColorAttribute;
    const cyan = new THREE.Color('#8ff7ff');
    const gold = new THREE.Color('#ffd577');
    for (let k = 0; k < 4; k++) {
      const slot = (index * 4 + k) % 96;
      const tail = k / 4;
      attr.setXYZ(
        slot,
        this.flagTipWorld.x + (Math.random() - 0.5) * (0.1 + tail * 0.35),
        this.flagTipWorld.y + (Math.random() - 0.5) * (0.1 + tail * 0.22),
        this.flagTipWorld.z + (Math.random() - 0.5) * (0.1 + tail * 0.22),
      );
      const color = k % 2 === 0 ? cyan : gold;
      colorAttr.setXYZ(slot, color.r, color.g, color.b);
    }
    attr.needsUpdate = true;
    colorAttr.needsUpdate = true;
    (this.trail.geometry as THREE.BufferGeometry).setDrawRange(0, 96);
    this.trailMaterial.opacity = 0.9;
    this.trail.visible = true;
  }

  private trailGeometryReset(): void {
    this.trailPositions.fill(9999);
    this.trailAttribute.needsUpdate = true;
    (this.trail.geometry as THREE.BufferGeometry).setDrawRange(0, 0);
  }

  private flagGeometryFor(): THREE.BufferGeometry {
    const cols = 12;
    const rows = 6;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let row = 0; row <= rows; row++) {
      const v = row / rows;
      for (let col = 0; col <= cols; col++) {
        const u = col / cols;
        positions.push(u * 1.32, -1.84 + v * 0.77, 0);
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

  private lathe(
    points: Array<[number, number]>,
    segments: number,
    material: THREE.Material,
    parent: THREE.Object3D,
  ): THREE.Mesh {
    const geometry = this.geometry(
      new THREE.LatheGeometry(
        points.map(([radius, y]) => new THREE.Vector2(Math.max(0.001, radius), y)),
        segments,
      ),
    );
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }

  private tube(
    points: THREE.Vector3[],
    radius: number,
    material: THREE.Material,
    parent: THREE.Object3D,
    segments = 10,
  ): THREE.Mesh {
    const curve = new THREE.CatmullRomCurve3(points);
    const mesh = new THREE.Mesh(
      this.geometry(new THREE.TubeGeometry(curve, 18, radius, segments, false)),
      material,
    );
    parent.add(mesh);
    return mesh;
  }

  private sphere(
    radius: number,
    material: THREE.Material,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    widthSegments = 18,
    heightSegments = 14,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      this.geometry(new THREE.SphereGeometry(radius, widthSegments, heightSegments)),
      material,
    );
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private torus(
    radius: number,
    tube: number,
    material: THREE.Material,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    rotationX: number,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      this.geometry(new THREE.TorusGeometry(radius, tube, 8, 26)),
      material,
    );
    mesh.position.set(x, y, z);
    mesh.rotation.x = rotationX;
    parent.add(mesh);
    return mesh;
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


function makeAnimeHeadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  // Equirectangular head texture: the face is painted at u = 0.5, +Z.
  canvas.width = 1024;
  canvas.height = 512;
  const context = canvas.getContext('2d')!;

  // Unlit skin base keeps the face readable under every circuit's neon wash.
  const skinGradient = context.createLinearGradient(0, 0, 0, 512);
  skinGradient.addColorStop(0, '#f7d8c2');
  skinGradient.addColorStop(0.56, '#f6ccb2');
  skinGradient.addColorStop(1, '#efbfa6');
  context.fillStyle = skinGradient;
  context.fillRect(0, 0, 1024, 512);

  // Soft hair shadow across the forehead.
  const hairShadow = context.createLinearGradient(0, 0, 0, 150);
  hairShadow.addColorStop(0, 'rgba(79, 42, 31, 0.35)');
  hairShadow.addColorStop(1, 'rgba(79, 42, 31, 0)');
  context.fillStyle = hairShadow;
  context.fillRect(0, 0, 1024, 160);

  const eyeY = 246;
  const eyeOffset = 93;
  const eyeWidth = 100;
  const eyeHeight = 62;

  context.lineCap = 'round';
  // Tapered brows.
  context.strokeStyle = 'rgba(88, 50, 40, 0.82)';
  context.lineWidth = 8;
  context.beginPath();
  context.moveTo(334, 158);
  context.quadraticCurveTo(410, 139, 487, 159);
  context.moveTo(537, 159);
  context.quadraticCurveTo(614, 139, 690, 158);
  context.stroke();

  for (const side of [-1, 1] as const) {
    const cx = 512 + side * eyeOffset;
    context.save();
    context.translate(cx, eyeY);

    // Eyelid shadow.
    context.beginPath();
    context.ellipse(0, 2, eyeWidth * 0.62, eyeHeight * 0.6, 0, 0, Math.PI * 2);
    context.fillStyle = 'rgba(154, 76, 78, 0.12)';
    context.fill();

    // Large anime eye white.
    context.beginPath();
    context.moveTo(-eyeWidth * 0.56, 3);
    context.bezierCurveTo(
      -eyeWidth * 0.3,
      -eyeHeight * 0.62,
      eyeWidth * 0.3,
      -eyeHeight * 0.62,
      eyeWidth * 0.55,
      -eyeHeight * 0.12,
    );
    context.bezierCurveTo(
      eyeWidth * 0.67,
      eyeHeight * 0.08,
      eyeWidth * 0.36,
      eyeHeight * 0.45,
      -eyeWidth * 0.54,
      3,
    );
    context.closePath();
    context.fillStyle = '#fbfaf5';
    context.fill();

    // Cyan iris, limbal ring and deep pupil.
    const irisGradient = context.createRadialGradient(-5, -4, 3, 0, 2, 39);
    irisGradient.addColorStop(0, '#9ffff4');
    irisGradient.addColorStop(0.32, '#28d7df');
    irisGradient.addColorStop(0.72, '#08768f');
    irisGradient.addColorStop(1, '#04213a');
    context.beginPath();
    context.ellipse(0, 4, 38, 42, 0, 0, Math.PI * 2);
    context.fillStyle = irisGradient;
    context.fill();
    context.beginPath();
    context.ellipse(0, 4, 15, 29, 0, 0, Math.PI * 2);
    context.fillStyle = '#08111c';
    context.fill();
    // Bright catchlights make the gaze pop at gameplay distance.
    context.beginPath();
    context.arc(-13, -12, 12, 0, Math.PI * 2);
    context.fillStyle = 'rgba(255,255,255,0.98)';
    context.fill();
    context.beginPath();
    context.arc(14, 18, 6, 0, Math.PI * 2);
    context.fillStyle = 'rgba(255,255,255,0.8)';
    context.fill();
    context.beginPath();
    context.arc(-3, 27, 3.4, 0, Math.PI * 2);
    context.fillStyle = 'rgba(134,255,246,0.7)';
    context.fill();

    // Bold upper lash and winged outer corner.
    context.beginPath();
    context.moveTo(-eyeWidth * 0.62, 4);
    context.bezierCurveTo(
      -eyeWidth * 0.34,
      -eyeHeight * 0.72,
      eyeWidth * 0.28,
      -eyeHeight * 0.72,
      eyeWidth * 0.57,
      -eyeHeight * 0.14,
    );
    context.bezierCurveTo(
      eyeWidth * 0.28,
      -eyeHeight * 0.48,
      -eyeWidth * 0.22,
      -eyeHeight * 0.47,
      -eyeWidth * 0.6,
      -2,
    );
    context.closePath();
    context.fillStyle = '#16131b';
    context.fill();
    context.beginPath();
    context.moveTo(eyeWidth * 0.5, -eyeHeight * 0.16);
    context.quadraticCurveTo(eyeWidth * 0.78, -eyeHeight * 0.43, eyeWidth * 0.84, -eyeHeight * 0.77);
    context.quadraticCurveTo(eyeWidth * 0.66, -eyeHeight * 0.34, eyeWidth * 0.39, -eyeHeight * 0.17);
    context.closePath();
    context.fillStyle = '#16131b';
    context.fill();

    // Lower lash line.
    context.strokeStyle = 'rgba(91, 47, 48, 0.65)';
    context.lineWidth = 3;
    context.beginPath();
    context.moveTo(-eyeWidth * 0.35, eyeHeight * 0.32);
    context.quadraticCurveTo(0, eyeHeight * 0.42, eyeWidth * 0.38, eyeHeight * 0.18);
    context.stroke();
    context.restore();

    // Blush.
    context.beginPath();
    context.ellipse(cx - side * 31, 327, 38, 17, side * 0.16, 0, Math.PI * 2);
    context.fillStyle = 'rgba(238, 112, 116, 0.22)';
    context.fill();
    // Tiny cyber cheek accent.
    context.strokeStyle = 'rgba(255, 211, 106, 0.7)';
    context.lineWidth = 2.4;
    context.beginPath();
    context.moveTo(cx + side * 55, 309);
    context.lineTo(cx + side * 76, 302);
    context.stroke();
  }

  // Nose shadow.
  context.strokeStyle = 'rgba(160, 91, 73, 0.38)';
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(514, 281);
  context.quadraticCurveTo(506, 301, 514, 306);
  context.stroke();

  // Confident little smile.
  context.strokeStyle = 'rgba(158, 65, 76, 0.95)';
  context.lineWidth = 5;
  context.beginPath();
  context.moveTo(452, 350);
  context.quadraticCurveTo(512, 374, 572, 350);
  context.stroke();
  context.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(470, 357);
  context.quadraticCurveTo(512, 367, 554, 357);
  context.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  return texture;
}
