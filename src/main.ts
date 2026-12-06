import './style.css';
import * as THREE from 'three';
import type {
  CarConfig,
  GameMode,
  GameState,
  RaceResult,
  TrackConfig,
  UpgradeKeyLike,
} from './types/game';
import {
  ARCHETYPE_LABEL,
  CARS,
  MAX_UPGRADE_LEVEL,
  PAINT_PRESETS,
  UPGRADE_PRICES,
  getCarById,
  resolveCarStats,
} from './config/cars';
import {
  DIFFICULTY_LABEL,
  TRACKS,
  getTrackById,
  trackDisplayName,
} from './config/tracks';
import { TrackPath, TrackView } from './core/TrackBuilder';
import { CarMesh } from './core/CarMesh';
import { VehiclePhysics } from './core/Physics';
import { CameraRig } from './core/CameraRig';
import { InputManager } from './core/InputManager';
import { RaceManager } from './core/RaceManager';
import { SparkParticles } from './core/SparkParticles';
import { BotDriver, BOT_PROFILES } from './ai/BotDriver';
import { SynthAudio } from './audio/SynthAudio';
import { HudManager, applyCssTheme, formatTimeMs } from './ui/HudManager';
import { SaveManager } from './ui/SaveManager';

const FIXED_DT = 1 / 120;

declare global {
  interface Window {
    __NEON_DEBUG__?: {
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      physics: VehiclePhysics;
      trackView: TrackView;
      carMesh: CarMesh;
      save: SaveManager;
      getState: () => GameState;
      getRace: () => RaceManager | null;
      makeBotDriver: (index?: number) => BotDriver;
      app: unknown;
    };
  }
}

function mustGet<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

function clampIndex(raw: string | null, length: number): number {
  const value = raw === null ? 0 : Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return 0;
  return Math.min(length - 1, Math.max(0, value));
}

function accentFor(color: string): string {
  const accent = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.52);
  return `#${accent.getHexString()}`;
}

function barPercent(value: number, max: number): number {
  return Math.min(100, Math.max(0, (value / max) * 100));
}

const UPGRADE_META: { key: UpgradeKeyLike; label: string; description: string }[] = [
  { key: 'engineLevel', label: '引擎 // ENGINE', description: '+3% 极速与加速' },
  { key: 'tiresLevel', label: '轮胎 // TIRES', description: '+4% 操控与漂移' },
  { key: 'nitroLevel', label: '氮气 // NITRO', description: '+5% 氮气效率' },
];

const urlParams = new URLSearchParams(window.location.search);
const initialTrack = TRACKS[clampIndex(urlParams.get('track'), TRACKS.length)] ?? TRACKS[0]!;
const initialMode: GameMode = urlParams.get('mode') === 'ai' ? 'AI_RACE' : 'TIME_TRIAL';

class GameApp {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly cameraRig: CameraRig;
  private readonly input = new InputManager();
  private readonly audio = new SynthAudio();
  private readonly save = new SaveManager();
  private readonly menuScreen = mustGet('screen-menu');
  private readonly trackListEl = mustGet('track-list');
  private readonly carListEl = mustGet('car-list');
  private readonly carStatsEl = mustGet('car-stats');
  private readonly menuCoinsEl = mustGet('menu-coins');
  private readonly menuBestLapEl = mustGet<HTMLElement>('menu-best-lap');
  private readonly previewCarEl = mustGet('menu-preview-car');
  private readonly startModeLabel = mustGet('start-mode-label');
  private readonly garageModal = mustGet('garage-modal');
  private readonly garageCoinsEl = mustGet('garage-coins');
  private readonly garageCarNameEl = mustGet('garage-car-name');
  private readonly garageCarArchEl = mustGet('garage-car-arch');
  private readonly garageCarTabsEl = mustGet('garage-car-tabs');
  private readonly garageLiveNameEl = mustGet('garage-live-name');
  private readonly garageLockEl = mustGet('garage-lock');
  private readonly garageUnlockCostEl = mustGet('garage-unlock-cost');
  private readonly paintSwatchesEl = mustGet('paint-swatches');
  private readonly upgradeListEl = mustGet('upgrade-list');
  private readonly garageStatsEl = mustGet('garage-stats');
  private readonly menuToastEl = mustGet('menu-toast');
  private readonly flashEl = mustGet('fx-flash');
  private readonly ghostToggleEl = mustGet<HTMLButtonElement>('btn-ghost');
  private readonly ghostToggleStateEl = mustGet('ghost-toggle-state');
  private readonly sparkSystem = new SparkParticles();

  private hud!: HudManager;
  private trackView!: TrackView;
  private carMesh!: CarMesh;
  private physics!: VehiclePhysics;
  private trackConfig!: TrackConfig;
  private carConfig!: CarConfig;

  private race: RaceManager | null = null;
  private state: GameState = 'MENU';
  private selectedMode: GameMode = initialMode;
  private selectedTrackId = initialTrack.id;
  private selectedCarId = this.save.selectedCarId;
  private playerPaint = this.save.selectedColor;
  private garageCarId: string | null = null;
  private garagePaint = '';
  private garagePreviewMesh: CarMesh | null = null;
  private garagePreviewAngle = 0;
  private ghostEnabled = true;
  private paused = false;
  private elapsed = 0;
  private accumulator = 0;
  private lastFrame = 0;
  private resultsTimer: number | null = null;
  private menuToastTimer: number | null = null;
  private readonly trackPaths = new Map<string, TrackPath>();
  private hemiLight!: THREE.HemisphereLight;
  private rimLight!: THREE.DirectionalLight;
  private warmLight!: THREE.PointLight;

  constructor() {
    const canvas = mustGet<HTMLCanvasElement>('scene');
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.cameraRig = new CameraRig(window.innerWidth / window.innerHeight);
    this.setupReflectionEnvironment();
    this.setupEnvironment();
    this.scene.add(this.sparkSystem.points);

    if (urlParams.get('car') !== null) {
      const candidate = CARS[clampIndex(urlParams.get('car'), CARS.length)];
      if (candidate && this.save.isCarUnlocked(candidate.id)) {
        this.selectedCarId = candidate.id;
        this.save.setSelectedCar(candidate.id);
      }
    }

    this.buildSession(
      getTrackById(this.selectedTrackId),
      getCarById(this.selectedCarId),
      this.playerPaint,
    );

    if (this.input.isTouchDevice) {
      document.body.classList.add('touch-ui');
    }

    this.hud = new HudManager(this.trackView, this.selectedMode);
    this.hud.onReset = () => this.respawn();
    this.hud.onRestart = () => this.startRace();
    this.hud.onBackToMenu = () => this.showMenu();
    this.hud.onMuteToggle = () => this.audio.toggleMute();
    this.hud.onPauseToggle = () => this.togglePause();
    this.hud.onResume = () => this.resumeGame();
    this.hud.onPauseRestart = () => {
      this.resumeGame();
      this.startRace();
    };
    this.hud.onPauseMainMenu = () => {
      this.resumeGame();
      this.showMenu();
    };
    this.hud.setMute(this.audio.isMuted);
    this.hud.setBestLap(this.save.getBestLap(this.trackConfig.id)?.timeMs ?? null);

    this.input.onFirstInteraction = () => {
      void this.audio.unlock();
    };

    this.bindEvents();
    this.renderMenu();
    this.showMenu();
    this.refreshDebug();

    this.lastFrame = performance.now();
    requestAnimationFrame(this.frame);
  }

  /* ------------------------------------------------------------------ */
  /*  Scene / session                                                    */
  /* ------------------------------------------------------------------ */

  private setupReflectionEnvironment(): void {
    // Build a small procedural cyber-night sky and a ring of neon panels, then
    // bake it into a PMREM cubemap. Physical car paint and glass pick this up
    // through scene.environment, giving moving neon highlights in the paint.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#03020b');

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(60, 32, 16),
      new THREE.ShaderMaterial({
        uniforms: {
          topColor: { value: new THREE.Color('#030012') },
          midColor: { value: new THREE.Color('#10052a') },
          glowColor: { value: new THREE.Color('#ff2a85') },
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
          uniform vec3 midColor;
          uniform vec3 glowColor;
          varying vec3 vDir;
          void main() {
            float h = normalize(vDir).y;
            vec3 col = mix(midColor, topColor, smoothstep(-0.1, 0.8, h));
            float horizon = pow(max(0.0, 1.0 - abs(h) * 4.0), 3.0);
            col += glowColor * horizon * 0.55;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    envScene.add(sky);

    const panelGeometry = new THREE.PlaneGeometry(18, 8);
    const panels: { color: string; x: number; y: number; z: number; sx: number; sy: number }[] = [
      { color: '#00f0ff', x: -26, y: 8, z: -16, sx: 1.4, sy: 0.9 },
      { color: '#ff2a85', x: 26, y: 7, z: -10, sx: 1.2, sy: 0.8 },
      { color: '#7c4dff', x: 3, y: 16, z: 28, sx: 1.6, sy: 0.7 },
      { color: '#ffbe0b', x: -22, y: -4, z: 22, sx: 0.9, sy: 0.45 },
    ];
    for (const panel of panels) {
      const material = new THREE.MeshBasicMaterial({
        color: panel.color,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(panelGeometry, material);
      mesh.position.set(panel.x, panel.y, panel.z);
      mesh.scale.set(panel.sx, panel.sy, 1);
      mesh.lookAt(0, 2, 0);
      envScene.add(mesh);
    }

    const overhead = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 2),
      new THREE.MeshBasicMaterial({ color: '#2c6fff', side: THREE.DoubleSide }),
    );
    overhead.position.set(0, 26, 0);
    overhead.lookAt(0, 0, 0);
    envScene.add(overhead);

    const environmentTarget = pmrem.fromScene(envScene, 0.035);
    this.scene.environment = environmentTarget.texture;
    if ('environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = 0.7;
    }
    pmrem.dispose();

    envScene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        (object.material as THREE.Material).dispose();
      }
    });
  }

  private setupEnvironment(): void {
    const hemi = new THREE.HemisphereLight('#05030f', '#0b0618', 1.1);
    this.scene.add(hemi);
    this.hemiLight = hemi;

    const key = new THREE.DirectionalLight('#cfe6ff', 1.35);
    key.position.set(260, 420, -220);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight('#00f0ff', 1.5);
    rim.position.set(-320, 160, 260);
    this.scene.add(rim);
    this.rimLight = rim;

    const warm = new THREE.PointLight('#ff2a85', 18, 280, 1.8);
    warm.position.set(0, 18, -160);
    this.scene.add(warm);
    this.warmLight = warm;
  }

  private applyTrackTheme(track: TrackConfig): void {
    this.scene.fog = new THREE.FogExp2(track.fogColor, 0.00135);
    this.scene.background = new THREE.Color(track.skyColor);
    this.hemiLight.color.set(track.skyColor);
    this.hemiLight.groundColor.set(track.fogColor);
    this.rimLight.color.set(track.neonColor);
    this.warmLight.color.set(track.neonColor);
    applyCssTheme(track.neonColor);
  }

  private buildSession(track: TrackConfig, car: CarConfig, paint: string): void {
    this.race?.dispose();
    this.race = null;

    if (this.trackView) {
      this.scene.remove(this.trackView.group);
      this.trackView.dispose();
    }
    if (this.carMesh) {
      this.scene.remove(this.carMesh.group);
      this.scene.remove(this.carMesh.effectsRoot);
      this.carMesh.dispose();
    }

    this.trackConfig = track;
    this.carConfig = car;
    this.selectedTrackId = track.id;
    this.selectedCarId = car.id;
    this.playerPaint = paint;

    this.trackView = new TrackView(track);
    this.scene.add(this.trackView.group);

    this.carMesh = new CarMesh(car, {
      primaryColor: paint,
      accentColor: accentFor(paint),
    });
    this.scene.add(this.carMesh.group, this.carMesh.effectsRoot);

    this.physics = new VehiclePhysics(
      this.trackView.path,
      car,
      this.save.getUpgrades(car.id),
    );
    this.attachPhysicsCallbacks();
    this.physics.reset(0.004, 0);
    this.carMesh.setTransform(this.physics.position, this.physics.heading, this.physics.pitch);

    this.applyTrackTheme(track);
    this.cameraRig.snapTo(this.physics.position, this.physics.heading);

    if (this.hud) {
      this.hud.configure(this.trackView, this.selectedMode);
      this.hud.setBestLap(this.save.getBestLap(track.id)?.timeMs ?? null);
    }
    this.refreshDebug();
  }

  private attachPhysicsCallbacks(): void {
    this.physics.onCollision = (intensity) => {
      this.cameraRig.addShake(intensity);
      this.audio.playCollision(intensity);
      this.flashScreen();
    };
    this.physics.onDriftEnd = (charge) => {
      this.audio.playDriftEnd(charge / 100);
      this.hud?.showToast('出弯加速 // DRIFT BOOST');
      this.cameraRig.addShake(0.12);
    };
    this.physics.onBoost = (power) => {
      if (power >= 0.9) this.flashScreen();
    };
  }

  private rebuildPhysics(): void {
    this.race?.dispose();
    this.race = null;
    this.physics = new VehiclePhysics(
      this.trackView.path,
      this.carConfig,
      this.save.getUpgrades(this.carConfig.id),
    );
    this.attachPhysicsCallbacks();
    this.physics.reset(0.004, 0);
    this.carMesh.setTransform(this.physics.position, this.physics.heading, this.physics.pitch);
    this.refreshDebug();
  }

  private refreshDebug(): void {
    if (!import.meta.env.DEV) return;
    window.__NEON_DEBUG__ = {
      scene: this.scene,
      camera: this.cameraRig.camera,
      renderer: this.renderer,
      physics: this.physics,
      trackView: this.trackView,
      carMesh: this.carMesh,
      save: this.save,
      getState: () => this.state,
      getRace: () => this.race,
      makeBotDriver: (index = 0) => new BotDriver(BOT_PROFILES[index] ?? BOT_PROFILES[0]!, 99),
      app: this,
    };
  }

  /* ------------------------------------------------------------------ */
  /*  Menu                                                               */
  /* ------------------------------------------------------------------ */

  private bindEvents(): void {
    mustGet('btn-start').addEventListener('click', () => {
      void this.audio.unlock();
      this.startRace();
    });
    mustGet('btn-garage').addEventListener('click', () => this.openGarage(this.selectedCarId));
    this.ghostToggleEl.addEventListener('click', () => this.toggleGhost());

    document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((button) => {
      button.addEventListener('click', () => {
        const mode = button.dataset.mode;
        if (mode === 'TIME_TRIAL' || mode === 'AI_RACE') this.setMode(mode);
      });
    });

    this.trackListEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.track-card');
      if (!target || !target.dataset.track) return;
      this.selectTrack(target.dataset.track);
    });

    this.carListEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.car-card');
      if (!target || !target.dataset.car) return;
      const carId = target.dataset.car;
      if (this.save.isCarUnlocked(carId)) this.selectCar(carId);
      else this.openGarage(carId);
    });

    this.garageCarTabsEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.garage-tab');
      const carId = target?.dataset.carTab;
      if (carId) this.selectGarageCar(carId);
    });
    mustGet('garage-close').addEventListener('click', () => this.closeGarage());
    mustGet('garage-done').addEventListener('click', () => this.closeGarage());
    document
      .querySelector<HTMLElement>('.garage-backdrop')
      ?.addEventListener('click', () => this.closeGarage());
    mustGet('garage-unlock').addEventListener('click', () => {
      if (this.garageCarId) this.unlockCar(this.garageCarId);
    });

    this.paintSwatchesEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.paint-swatch');
      const color = target?.dataset.paint;
      if (color) this.applyPaint(color);
    });

    this.upgradeListEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('.upgrade-buy');
      const key = target?.dataset.upgrade as UpgradeKeyLike | undefined;
      if (key) this.buyUpgrade(key);
    });

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Escape') {
        if (!this.garageModal.classList.contains('is-hidden')) {
          event.preventDefault();
          this.closeGarage();
          return;
        }
        if (this.state === 'COUNTDOWN' || this.state === 'RACING') {
          event.preventDefault();
          this.togglePause();
        }
        return;
      }
      if (
        event.code === 'KeyC' &&
        !this.paused &&
        (this.state === 'COUNTDOWN' || this.state === 'RACING')
      ) {
        event.preventDefault();
        if (!event.repeat) {
          this.cameraRig.cycleMode();
          this.hud.showToast(`视角 // CAMERA · ${this.cameraRig.modeLabel}`, 1300);
        }
        return;
      }
      if (
        event.code === 'Enter' &&
        this.state === 'MENU' &&
        this.garageModal.classList.contains('is-hidden')
      ) {
        event.preventDefault();
        void this.audio.unlock();
        this.startRace();
      }
    });
  }

  private handleResize = (): void => {
    this.cameraRig.setAspect(window.innerWidth / window.innerHeight);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  };

  private renderMenu(): void {
    this.menuCoinsEl.textContent = String(this.save.coins);
    this.garageCoinsEl.textContent = String(this.save.coins);
    this.previewCarEl.textContent = this.carConfig.name;

    document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((button) => {
      button.classList.toggle('active', button.dataset.mode === this.selectedMode);
    });

    const record = this.save.getBestLap(this.selectedTrackId);
    this.menuBestLapEl.textContent = record ? formatTimeMs(record.timeMs) : '--:--.---';
    this.startModeLabel.textContent =
      this.selectedMode === 'AI_RACE'
        ? `AI 排位赛 // AI RIVALS · 6 车`
        : `计时赛 // TIME TRIAL · ${this.trackConfig.laps} 圈`;

    this.ghostToggleEl.classList.toggle('is-hidden', this.selectedMode !== 'TIME_TRIAL');
    this.ghostToggleEl.classList.toggle('is-off', !this.ghostEnabled);
    this.ghostToggleEl.setAttribute('aria-pressed', String(this.ghostEnabled));
    this.ghostToggleStateEl.textContent = this.ghostEnabled
      ? '开启 // ON'
      : '关闭 // OFF';

    this.renderTrackCards();
    this.renderCarCards();
    this.renderCarStats();

    if (!this.garageModal.classList.contains('is-hidden') && this.garageCarId) {
      this.renderGarage();
    }
  }

  private renderTrackCards(): void {
    this.trackListEl.innerHTML = TRACKS.map((track) => {
      const active = track.id === this.selectedTrackId ? 'is-active' : '';
      return `<button class="track-card ${active}" data-track="${track.id}" type="button">
        <canvas class="track-thumb" width="112" height="76"></canvas>
        <span class="track-info">
          <b>${trackDisplayName(track)}</b>
          <em>${DIFFICULTY_LABEL[track.difficulty]} · ${track.roadWidth}M · ${track.laps} 圈</em>
        </span>
        <span class="track-diff">0${track.difficulty}</span>
      </button>`;
    }).join('');

    this.trackListEl.querySelectorAll<HTMLElement>('.track-card').forEach((card) => {
      const trackId = card.dataset.track;
      const track = TRACKS.find((candidate) => candidate.id === trackId);
      const canvas = card.querySelector<HTMLCanvasElement>('.track-thumb');
      if (track && canvas) this.drawTrackThumb(canvas, track);
    });
  }

  private getTrackPath(track: TrackConfig): TrackPath {
    let path = this.trackPaths.get(track.id);
    if (!path) {
      path = new TrackPath(track);
      this.trackPaths.set(track.id, path);
    }
    return path;
  }

  private drawTrackThumb(canvas: HTMLCanvasElement, track: TrackConfig): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const width = 56;
    const height = 38;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#05070f';
    ctx.fillRect(0, 0, width, height);

    const path = this.getTrackPath(track);
    const outline = path.getOutline(90);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const point of outline) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minZ = Math.min(minZ, point.z);
      maxZ = Math.max(maxZ, point.z);
    }
    const pad = 5;
    const scale = Math.min(
      (width - pad * 2) / Math.max(1, maxX - minX),
      (height - pad * 2) / Math.max(1, maxZ - minZ),
    );
    const offsetX = (width - (maxX - minX) * scale) / 2;
    const offsetY = (height - (maxZ - minZ) * scale) / 2;
    const project = (x: number, z: number): { x: number; y: number } => ({
      x: offsetX + (x - minX) * scale,
      y: offsetY + (z - minZ) * scale,
    });

    ctx.beginPath();
    outline.forEach((point, index) => {
      const p = project(point.x, point.z);
      if (index === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = track.neonColor;
    ctx.lineWidth = 1.1;
    ctx.shadowColor = track.neonColor;
    ctx.shadowBlur = 4;
    ctx.stroke();
    ctx.shadowBlur = 0;

    const start = path.frameAt(0);
    const half = path.halfWidth;
    const a = project(
      start.position.x - start.right.x * half,
      start.position.z - start.right.z * half,
    );
    const b = project(
      start.position.x + start.right.x * half,
      start.position.z + start.right.z * half,
    );
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  private renderCarCards(): void {
    this.carListEl.innerHTML = CARS.map((car) => {
      const unlocked = this.save.isCarUnlocked(car.id);
      const selected = car.id === this.selectedCarId;
      const active = selected ? 'is-active' : '';
      const locked = unlocked ? '' : 'is-locked';
      const chipColor = selected ? this.playerPaint : car.primaryColor;
      const state = selected
        ? '出战 // ACTIVE'
        : unlocked
          ? '可用 // READY'
          : `未解锁 // ${car.unlockCost} CR`;
      return `<button class="car-card ${active} ${locked}" data-car="${car.id}" style="--car-color:${chipColor}" type="button">
        <span class="car-chip"></span>
        <span class="car-info">
          <b>${car.name}</b>
          <em>${ARCHETYPE_LABEL[car.archetype]}</em>
        </span>
        <span class="car-state">${state}</span>
      </button>`;
    }).join('');
  }

  private renderCarStats(): void {
    const upgrades = this.save.getUpgrades(this.carConfig.id);
    const stats = resolveCarStats(this.carConfig, upgrades);
    const rows: [string, number, string][] = [
      ['极速', barPercent(stats.maxSpeed, 84), `${Math.round(stats.maxSpeed * 3.6)}`],
      ['加速', barPercent(stats.acceleration, 34), `${stats.acceleration.toFixed(1)}`],
      ['操控', barPercent(stats.handling, 3.4), `${stats.handling.toFixed(2)}`],
      ['漂移', barPercent(stats.driftFactor, 1.7), `${stats.driftFactor.toFixed(2)}`],
    ];
    this.carStatsEl.innerHTML = `
      <div class="car-stats-head">
        <span>遥测 // TELEMETRY</span>
        <b>E${upgrades.engineLevel} · T${upgrades.tiresLevel} · N${upgrades.nitroLevel}</b>
      </div>
      ${rows
        .map(
          ([label, percent, value]) => `<div class="stat-row">
            <span>${label}</span>
            <div class="stat-bar"><i style="width:${percent.toFixed(1)}%"></i></div>
            <b>${value}</b>
          </div>`,
        )
        .join('')}
    `;
  }

  private setMode(mode: GameMode): void {
    if (this.state !== 'MENU' || this.selectedMode === mode) return;
    this.selectedMode = mode;
    if (this.race) {
      this.race.dispose();
      this.race = null;
    }
    this.renderMenu();
  }

  private toggleGhost(): void {
    if (this.state !== 'MENU') return;
    this.ghostEnabled = !this.ghostEnabled;
    this.race?.setGhostEnabled(this.ghostEnabled);
    this.renderMenu();
    this.showMenuToast(
      this.ghostEnabled
        ? '幽灵车领跑：开启 // GHOST CAR: ON'
        : '幽灵车领跑：关闭 // GHOST CAR: OFF',
    );
  }

  private selectTrack(trackId: string): void {
    if (this.state !== 'MENU' || trackId === this.selectedTrackId) return;
    const track = getTrackById(trackId);
    this.selectedTrackId = track.id;
    this.buildSession(track, this.carConfig, this.playerPaint);
    this.renderMenu();
  }

  private selectCar(carId: string): void {
    if (this.state !== 'MENU' || !this.save.isCarUnlocked(carId)) return;
    if (carId === this.selectedCarId) return;
    const car = getCarById(carId);
    this.save.setSelectedCar(car.id);
    this.buildSession(this.trackConfig, car, this.playerPaint);
    this.renderMenu();
  }

  private applyPaint(color: string): void {
    if (this.state !== 'MENU' || !this.garageCarId) return;
    this.garagePaint = color;
    this.garagePreviewMesh?.setPaint(color, accentFor(color));
    // Only the active machine commits the paint to the save file. Other
    // machines still preview their finish in the live 3D bay.
    if (
      this.garageCarId === this.selectedCarId &&
      this.save.isCarUnlocked(this.garageCarId)
    ) {
      this.save.setSelectedColor(color);
      this.playerPaint = color;
      this.carMesh.setPaint(color, accentFor(color));
    }
    this.renderMenu();
  }

  private openGarage(carId: string): void {
    if (this.state !== 'MENU') return;
    const car = CARS.find((candidate) => candidate.id === carId);
    if (!car) return;
    this.garageCarId = carId;
    this.garagePaint =
      carId === this.selectedCarId ? this.playerPaint : car.primaryColor;
    this.garagePreviewAngle = 0;
    this.buildGaragePreview();
    this.cameraRig.snapTo(this.physics.position, this.physics.heading);
    this.menuScreen.classList.add('garage-open');
    this.garageModal.classList.remove('is-hidden');
    this.renderGarage();
  }

  private closeGarage(): void {
    this.disposeGaragePreview();
    this.garageModal.classList.add('is-hidden');
    this.menuScreen.classList.remove('garage-open');
    this.garageCarId = null;
    this.garagePaint = '';
    this.carMesh.group.visible = true;
    this.carMesh.effectsRoot.visible = true;
  }

  private disposeGaragePreview(): void {
    if (!this.garagePreviewMesh) return;
    this.garagePreviewMesh.dispose();
    this.garagePreviewMesh.group.removeFromParent();
    this.garagePreviewMesh = null;
  }

  private buildGaragePreview(): void {
    if (!this.garageCarId) return;
    this.disposeGaragePreview();
    const car = getCarById(this.garageCarId);
    const paint =
      this.garagePaint ||
      (car.id === this.selectedCarId ? this.playerPaint : car.primaryColor);
    this.garagePaint = paint;
    const mesh = new CarMesh(car, {
      primaryColor: paint,
      accentColor: accentFor(paint),
    });
    mesh.setTransform(this.physics.position, this.physics.heading, this.physics.pitch);
    this.scene.add(mesh.group);
    this.garagePreviewMesh = mesh;
    this.carMesh.group.visible = false;
    this.carMesh.effectsRoot.visible = false;
  }

  private selectGarageCar(carId: string): void {
    if (this.state !== 'MENU' || !this.garageCarId || carId === this.garageCarId) return;
    const car = CARS.find((candidate) => candidate.id === carId);
    if (!car) return;
    this.garageCarId = carId;
    this.garagePaint =
      carId === this.selectedCarId ? this.playerPaint : car.primaryColor;
    this.buildGaragePreview();
    this.renderGarage();
  }

  private renderGarage(): void {
    if (!this.garageCarId) return;
    const car = getCarById(this.garageCarId);
    const upgrades = this.save.getUpgrades(car.id);
    const unlocked = this.save.isCarUnlocked(car.id);
    const stats = resolveCarStats(car, upgrades);
    const paint = this.garagePaint || (car.id === this.selectedCarId ? this.playerPaint : car.primaryColor);

    this.garageCoinsEl.textContent = String(this.save.coins);
    this.garageCarNameEl.textContent = car.name;
    this.garageCarArchEl.textContent = ARCHETYPE_LABEL[car.archetype];
    this.garageLiveNameEl.textContent = car.name;

    this.garageCarTabsEl.innerHTML = CARS.map((candidate) => {
      const active = candidate.id === this.garageCarId ? 'is-active' : '';
      const locked = this.save.isCarUnlocked(candidate.id) ? '' : 'is-locked';
      return `<button class="garage-tab ${active} ${locked}" type="button" data-car-tab="${candidate.id}">${candidate.name}</button>`;
    }).join('');

    this.garageLockEl.classList.toggle('is-hidden', unlocked);
    this.garageUnlockCostEl.textContent = `${car.unlockCost} CR`;

    this.paintSwatchesEl.innerHTML = PAINT_PRESETS.map((color) => {
      const active = color === paint ? 'is-active' : '';
      return `<button class="paint-swatch ${active}" type="button" data-paint="${color}" style="--swatch:${color}" aria-label="涂装 / Paint ${color}"></button>`;
    }).join('');

    this.upgradeListEl.innerHTML = UPGRADE_META.map(({ key, label, description }) => {
      const level = upgrades[key];
      const price = UPGRADE_PRICES[key];
      const maxed = level >= MAX_UPGRADE_LEVEL;
      const affordable = this.save.coins >= price;
      const disabled = !unlocked || maxed || !affordable;
      const buttonText = !unlocked ? '未解锁' : maxed ? 'MAX' : `${price} CR`;
      const pips = Array.from(
        { length: MAX_UPGRADE_LEVEL },
        (_, index) => `<i class="${index < level ? 'on' : ''}"></i>`,
      ).join('');
      return `<div class="upgrade-row">
        <div class="upgrade-info">
          <b>${label}</b>
          <span>${description}</span>
          <div class="upgrade-pips">${pips}</div>
        </div>
        <span class="upgrade-level">LVL ${level}/${MAX_UPGRADE_LEVEL}</span>
        <button class="upgrade-buy" type="button" data-upgrade="${key}" ${disabled ? 'disabled' : ''}>${buttonText}</button>
      </div>`;
    }).join('');

    this.garageStatsEl.innerHTML = `
      <div class="garage-stat"><span>极速</span><b>${Math.round(stats.maxSpeed * 3.6)} KM/H</b></div>
      <div class="garage-stat"><span>加速</span><b>${stats.acceleration.toFixed(1)} M/S²</b></div>
      <div class="garage-stat"><span>操控</span><b>${stats.handling.toFixed(2)}</b></div>
      <div class="garage-stat"><span>漂移</span><b>${stats.driftFactor.toFixed(2)}</b></div>
    `;
  }

  private buyUpgrade(key: UpgradeKeyLike): void {
    if (this.state !== 'MENU' || !this.garageCarId) return;
    const carId = this.garageCarId;
    if (!this.save.isCarUnlocked(carId)) return;
    const upgrades = this.save.getUpgrades(carId);
    const level = upgrades[key];
    if (level >= MAX_UPGRADE_LEVEL) return;
    const price = UPGRADE_PRICES[key];
    if (!this.save.spendCoins(price)) {
      this.showMenuToast('积分不足 // NOT ENOUGH CREDITS');
      this.renderMenu();
      return;
    }
    this.save.setUpgrade(carId, key, level + 1);
    if (carId === this.selectedCarId) this.rebuildPhysics();
    const label = UPGRADE_META.find((meta) => meta.key === key)?.label ?? '升级';
    this.showMenuToast(`${label} · LVL ${level + 1}`);
    this.renderMenu();
  }

  private unlockCar(carId: string): void {
    if (this.state !== 'MENU') return;
    if (this.save.isCarUnlocked(carId)) return;
    if (!this.save.unlockCar(carId)) {
      this.showMenuToast('积分不足 // NOT ENOUGH CREDITS');
      return;
    }
    const car = getCarById(carId);
    const paint = this.garagePaint || this.playerPaint;
    this.save.setSelectedCar(car.id);
    this.save.setSelectedColor(paint);
    this.playerPaint = paint;
    this.buildSession(this.trackConfig, car, paint);
    this.carMesh.group.visible = false;
    this.carMesh.effectsRoot.visible = false;
    if (this.garageCarId === carId) {
      this.garagePaint = paint;
      this.buildGaragePreview();
    }
    this.showMenuToast(`${car.name} 已解锁 // UNLOCKED`);
    this.renderMenu();
    if (!this.garageModal.classList.contains('is-hidden')) this.renderGarage();
  }

  private showMenuToast(text: string, durationMs = 1600): void {
    if (this.menuToastTimer !== null) window.clearTimeout(this.menuToastTimer);
    this.menuToastEl.textContent = text;
    this.menuToastEl.classList.add('show');
    this.menuToastTimer = window.setTimeout(() => {
      this.menuToastEl.classList.remove('show');
      this.menuToastTimer = null;
    }, durationMs);
  }

  /* ------------------------------------------------------------------ */
  /*  Pause                                                              */
  /* ------------------------------------------------------------------ */

  private togglePause(): void {
    if (this.paused) this.resumeGame();
    else this.pauseGame();
  }

  private pauseGame(): void {
    if (
      this.paused ||
      (this.state !== 'COUNTDOWN' && this.state !== 'RACING')
    ) {
      return;
    }
    this.paused = true;
    this.accumulator = 0;
    this.hud.showPause();
    this.audio.setRacing(false);
  }

  private resumeGame(): void {
    if (!this.paused) return;
    this.paused = false;
    this.accumulator = 0;
    this.hud.hidePause();
    this.audio.setRacing(true);
  }

  /* ------------------------------------------------------------------ */
  /*  Race flow                                                          */
  /* ------------------------------------------------------------------ */

  private startRace(): void {
    this.paused = false;
    this.hud.hidePause();
    this.closeGarage();
    this.clearResultsTimer();
    const appEl = document.getElementById('app');
    if (appEl) appEl.scrollTop = 0;
    this.menuScreen.classList.add('is-hidden');
    this.hud.hideResults();
    this.hud.show();

    const race = this.ensureRace();
    race.setGhostEnabled(this.ghostEnabled);
    this.sparkSystem.clear();
    race.start();
    this.state = 'COUNTDOWN';
    this.cameraRig.snapTo(this.physics.position, this.physics.heading);
    this.audio.setRacing(true);
  }

  private ensureRace(): RaceManager {
    if (this.race && this.race.mode === this.selectedMode) return this.race;
    this.race?.dispose();
    this.race = new RaceManager({
      scene: this.scene,
      trackView: this.trackView,
      mode: this.selectedMode,
      playerPhysics: this.physics,
      playerMesh: this.carMesh,
      playerConfig: this.carConfig,
      playerPaint: this.playerPaint,
      hud: this.hud,
      audio: this.audio,
      save: this.save,
      ghostEnabled: this.ghostEnabled,
      onFinish: (result) => this.handleFinish(result),
      onPhaseChange: (phase) => {
        if (phase === 'RACING' && this.state === 'COUNTDOWN') this.state = 'RACING';
      },
      onPlayerBoostPad: () => this.cameraRig.addShake(0.16),
      onCarCollision: (event) => {
        this.sparkSystem.emit(event.point, event.normal, event.intensity);
        if (event.playerInvolved) {
          this.cameraRig.addShake(event.intensity * 0.82);
          this.audio.playCollision(event.intensity);
          if (event.intensity > 0.48) this.flashScreen();
        }
      },
    });
    return this.race;
  }

  private handleFinish(result: RaceResult): void {
    this.state = 'FINISHED';
    this.paused = false;
    this.hud.hidePause();
    this.audio.setRacing(false);
    this.clearResultsTimer();
    this.resultsTimer = window.setTimeout(() => {
      this.resultsTimer = null;
      this.hud.showResults(result, result.isNewBestLap);
    }, 850);
  }

  private clearResultsTimer(): void {
    if (this.resultsTimer !== null) {
      window.clearTimeout(this.resultsTimer);
      this.resultsTimer = null;
    }
  }

  private showMenu(): void {
    this.state = 'MENU';
    this.paused = false;
    this.hud.hidePause();
    this.audio.setRacing(false);
    this.clearResultsTimer();
    this.closeGarage();
    this.hud.hide();
    this.hud.hideResults();
    this.race?.dispose();
    this.race = null;
    this.physics.reset(0.004, 0);
    this.physics.finished = false;
    this.carMesh.resetEffects();
    this.carMesh.setTransform(this.physics.position, this.physics.heading, this.physics.pitch);
    this.cameraRig.snapTo(this.physics.position, this.physics.heading);
    this.menuScreen.classList.remove('is-hidden');
    this.sparkSystem.clear();
    this.renderMenu();
  }

  private respawn(): void {
    if (this.state !== 'RACING' || this.paused) return;
    this.physics.respawn();
    this.cameraRig.addShake(0.2);
    this.hud.showMessage('已复位 // RESET', 700, 'small');
  }

  private flashScreen(): void {
    this.flashEl.style.transition = 'none';
    this.flashEl.style.opacity = '0.5';
    window.setTimeout(() => {
      this.flashEl.style.transition = 'opacity 0.55s ease-out';
      this.flashEl.style.opacity = '0';
    }, 30);
  }

  /* ------------------------------------------------------------------ */
  /*  Main loop                                                          */
  /* ------------------------------------------------------------------ */

  private frame = (now: number): void => {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.elapsed += dt;

    if (this.input.consumeReset()) this.respawn();

    if (
      !this.paused &&
      this.race &&
      (this.state === 'COUNTDOWN' || this.state === 'RACING')
    ) {
      this.accumulator += dt;
      const drive = this.input.driveInput;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 10) {
        this.race.update(FIXED_DT, drive);
        this.accumulator -= FIXED_DT;
        steps++;
        if (this.race.phase === 'FINISHED') break;
      }
      if (steps === 10) this.accumulator = 0;
      if (this.state === 'COUNTDOWN' && this.race.phase === 'RACING') {
        this.state = 'RACING';
      }
    }

    this.accumulator = Math.min(this.accumulator, 0.2);
    this.trackView.update(this.elapsed);
    this.race?.updateVisuals(dt);
    this.sparkSystem.update(dt);
    if (this.garagePreviewMesh) {
      this.garagePreviewAngle += dt * 0.42;
      this.garagePreviewMesh.setTransform(
        this.physics.position,
        this.physics.heading + this.garagePreviewAngle,
        this.physics.pitch,
      );
      this.garagePreviewMesh.update(dt, {
        speed: 0,
        steer: 0,
        drifting: false,
        nitroActive: false,
        boosting: false,
      });
    }
    this.updateCar(dt);
    this.updateCamera(dt);
    this.updateAudio();
    this.updateHud();
    this.renderer.render(this.scene, this.cameraRig.camera);
    requestAnimationFrame(this.frame);
  };

  private updateCar(dt: number): void {
    this.carMesh.setTransform(this.physics.position, this.physics.heading, this.physics.pitch);
    this.carMesh.update(dt, {
      speed: this.physics.speed,
      steer: this.physics.steer,
      drifting: this.physics.isDrifting,
      nitroActive: this.physics.isNitroActive,
      boosting: this.physics.isBoosting,
      throttle: this.physics.throttle,
      travelHeading:
        Math.hypot(this.physics.velocity.x, this.physics.velocity.y) > 2
          ? Math.atan2(this.physics.velocity.x, this.physics.velocity.y)
          : this.physics.heading,
    });
  }

  private updateCamera(dt: number): void {
    if (this.state === 'MENU') {
      if (this.garageCarId && this.garagePreviewMesh) {
        const carPos = this.physics.position;
        const heading = this.physics.heading;
        const tangent = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
        const right = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
        const portrait = window.innerWidth < 900;
        const cameraPos = carPos
          .clone()
          .addScaledVector(tangent, portrait ? 3.8 : 3.8)
          .addScaledVector(right, portrait ? 2.6 : 5.2);
        cameraPos.y += portrait ? 1.9 : 1.5;
        this.cameraRig.camera.position.copy(cameraPos);
        const look = carPos
          .clone()
          .addScaledVector(right, portrait ? 0.2 : 1.8);
        look.y += portrait ? -0.35 : 0.55;
        this.cameraRig.camera.lookAt(look);
        return;
      }
      const t = this.elapsed * 0.16;
      const pos = this.physics.position;
      const radius = 13.5;
      this.cameraRig.camera.position.set(
        pos.x + Math.cos(t) * radius,
        pos.y + 4.1 + Math.sin(t * 0.7) * 0.5,
        pos.z + Math.sin(t) * radius,
      );
      this.cameraRig.camera.lookAt(pos.x, pos.y + 0.85, pos.z);
      return;
    }
    this.cameraRig.update(
      dt,
      this.physics.position,
      this.physics.heading,
      this.physics.speed,
      this.physics.stats.maxSpeed,
      {
        drifting: this.physics.isDrifting,
        nitroActive: this.physics.isNitroActive,
        boosting: this.physics.isBoosting,
        steer: this.physics.steer,
      },
    );
  }

  private updateAudio(): void {
    const driftIntensity = THREE.MathUtils.clamp(
      Math.abs(this.physics.lateralSpeed) / 10 + (this.physics.isDrifting ? 0.35 : 0),
      0,
      1,
    );
    this.audio.update({
      speed: this.physics.speed,
      maxSpeed: this.physics.stats.maxSpeed,
      throttle: Math.max(0, this.physics.throttle),
      driftIntensity,
      nitroActive: this.physics.isNitroActive,
      boosting: this.physics.isBoosting,
    });
  }

  private updateHud(): void {
    const physics = this.physics;
    const race = this.race;
    const awareness = race?.getPlayerAwareness() ?? {
      slipstream: false,
      blindLeft: false,
      blindRight: false,
    };
    const speedRatio = Math.min(
      1,
      physics.speedKmh / Math.max(1, physics.stats.maxSpeed * 3.6),
    );
    this.hud.update({
      speedKmh: physics.speedKmh,
      maxSpeedKmh: physics.stats.maxSpeed * 3.6,
      nitro: physics.nitro,
      driftCharge: physics.driftCharge,
      isDrifting: physics.isDrifting,
      isNitroActive: physics.isNitroActive,
      isBoosting: physics.isBoosting,
      gear:
        physics.speed < -0.5
          ? 'R'
          : String(Math.min(6, 1 + Math.floor(speedRatio * 5.99))),
      lap: race?.playerLap ?? 1,
      totalLaps: this.trackConfig.laps,
      elapsedMs: (race?.elapsed ?? 0) * 1000,
      bestLapMs:
        race?.hudBestLapMs ??
        this.save.getBestLap(this.selectedTrackId)?.timeMs ??
        null,
      slipstream: awareness.slipstream,
      blindLeft: awareness.blindLeft,
      blindRight: awareness.blindRight,
    });
    this.hud.updateMinimap(
      race?.getMinimapCars() ?? [
        {
          x: physics.position.x,
          z: physics.position.z,
          heading: physics.heading,
          color: this.playerPaint,
          isPlayer: true,
        },
      ],
    );
  }
}

function boot(): void {
  try {
    new GameApp();
  } catch (error) {
    const el = mustGet('boot-error');
    el.classList.remove('is-hidden');
    el.textContent = `FAILED TO INITIALISE WEBGL\n${(error as Error).message}`;
    console.error(error);
  }
}

boot();
