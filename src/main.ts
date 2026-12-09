import './style.css';
import * as THREE from 'three';
import type {
  CarConfig,
  CarGroup,
  ChampionshipState,
  CosmeticId,
  FlameColor,
  GameMode,
  GameState,
  RaceResult,
  TrackConfig,
  TrackContinent,
  UpgradeKeyLike,
  WeatherType,
  WheelStyle,
} from './types/game';
import {
  ARCHETYPE_LABEL,
  CAR_GROUP_LABELS,
  CAR_GROUP_ORDER,
  CARS,
  COSMETIC_ITEMS,
  CYBER_UPGRADE_START,
  MAX_UPGRADE_LEVEL,
  PAINT_PRESETS,
  getUpgradePrice,
  getCarById,
  resolveCarStats,
} from './config/cars';
import {
  TRACKS,
  TRACK_CONTINENT_LABELS,
  TRACK_CONTINENT_ORDER,
  getTrackById,
} from './config/tracks';
import { TrackPath, TrackView } from './core/TrackBuilder';
import { CarMesh } from './core/CarMesh';
import type { CarMeshOptions } from './core/CarMesh';
import { VehiclePhysics } from './core/Physics';
import { CameraRig } from './core/CameraRig';
import { InputManager } from './core/InputManager';
import { RaceManager } from './core/RaceManager';
import { RaceStarter } from './core/RaceStarter';
import { CelebrationSystem } from './core/CelebrationSystem';
import { SparkParticles } from './core/SparkParticles';
import { WeatherSystem } from './core/WeatherSystem';
import { DailyBountyManager } from './core/DailyBountyManager';
import { decodeChallenge, encodeChallenge } from './core/ChallengeCode';
import { BotDriver, BOT_PROFILES } from './ai/BotDriver';
import { SynthAudio } from './audio/SynthAudio';
import { HudManager, applyCssTheme, formatTimeMs } from './ui/HudManager';
import { SaveManager } from './ui/SaveManager';
import { OnlineDuel } from './net/OnlineDuel';
import type { DuelRaceConfig, DuelRacerInfo, DuelRemoteState } from './net/OnlineDuel';

const FIXED_DT = 1 / 120;

type ChipId = 'launch' | 'shield' | 'double';
const CHIP_DEFS: readonly {
  id: ChipId;
  label: string;
  labelEn: string;
  cost: number;
  description: string;
}[] = [
  { id: 'launch', label: '弹射起步', labelEn: 'LAUNCH', cost: 300, description: 'GO 瞬间获得加速与氮气。' },
  { id: 'shield', label: '防撞护盾', labelEn: 'SHIELD', cost: 400, description: '吸收一次碰撞伤害。' },
  { id: 'double', label: '双倍积分卡', labelEn: '2X CR', cost: 500, description: '本局结算积分翻倍。' },
];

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
  { key: 'engineLevel', label: '引擎 // ENGINE', description: 'LVL 6+ 赛博超频 · 高额极速上限' },
  { key: 'tiresLevel', label: '轮胎 // TIRES', description: 'LVL 6+ 赛博超频 · 抓地与漂移强化' },
  { key: 'nitroLevel', label: '氮气 // NITRO', description: 'LVL 6+ 赛博超频 · 氮气效率爆发' },
];

const UNDERGLOW_PRESETS: { value: string; label: string }[] = [
  { value: 'NONE', label: '关闭 // OFF' },
  { value: '#00f0ff', label: '青 // CYAN' },
  { value: '#ff2a85', label: '粉 // PINK' },
  { value: '#ffbe0b', label: '金 // GOLD' },
  { value: '#39ff88', label: '绿 // GREEN' },
  { value: '#7c4dff', label: '紫 // VIOLET' },
];

const WHEEL_STYLES: { value: WheelStyle; label: string }[] = [
  { value: 'SPOKE_5', label: '五辐 // SPOKE 5' },
  { value: 'MULTI_SPOKE', label: '多辐 // MULTI' },
  { value: 'AERO_DISC', label: '气动盘 // AERO' },
];

const FLAME_STYLES: { value: FlameColor; label: string; color: string }[] = [
  { value: 'CYAN_BLUE', label: '青蓝 // CYAN', color: '#2fc8ff' },
  { value: 'NEON_PURPLE', label: '紫红 // PURPLE', color: '#ff3cac' },
  { value: 'SOLAR_GOLD', label: '日金 // GOLD', color: '#ffb347' },
  { value: 'TOXIC_GREEN', label: '毒绿 // TOXIC', color: '#39ff88' },
];

const MODE_RULES: Record<GameMode, { title: string; text: string }> = {
  TIME_TRIAL: {
    title: '计时赛',
    text: '单人挑战圈速，最佳幽灵车同步领跑；刷新赛道纪录可获得额外积分。',
  },
  AI_RACE: {
    title: 'AI 排位赛',
    text: '与 5 台 AI 赛车同场竞速，按最终名次结算积分与奖金。',
  },
  ELIMINATION: {
    title: '淘汰赛',
    text: '每 20 秒淘汰排名最后一位的赛车；末位倒计时会变红，坚持到最后。',
  },
  DRIFT_ATTACK: {
    title: '漂移积分王',
    text: '连续漂移累积积分与 x1~x5 连击；撞墙会清空积分，冲金银铜牌。',
  },
  HOT_PURSUIT: {
    title: '警车通缉令',
    text: '三台警车追击；高速正撞与警车碰撞扣血，擦墙轻微损伤；冲过 3 个通缉检查点即可逃脱。',
  },
  SPLIT_SCREEN: {
    title: '同屏双人',
    text: '左右分屏双视角。1P: WASD + Space + Left Shift；2P: 方向键 + Enter/Slash + Right Shift。',
  },
  ONLINE_1V1: {
    title: '跨屏联机',
    text: 'PeerJS 点对点房间码；手机与电脑同场竞速，30Hz 同步位置、漂移与氮气状态。',
  },
  CHAMPIONSHIP: {
    title: '生涯锦标赛',
    text: '三阶三站积分制；每站按名次获得积分，传奇杯夺冠解锁 APEX-PROTO。',
  },
};

const CHAMPIONSHIP_POINTS = [25, 18, 15, 12, 10, 8];
const CHAMPIONSHIP_TRACKS: Record<ChampionshipState['tier'], readonly string[]> = {
  ROOKIE: ['monza-temple', 'silverstone', 'monaco-harbor'],
  MASTER: ['spa-forest', 'suzuka-figure-8', 'shanghai-circuit'],
  LEGEND: ['nurburg-green-hell', 'sarthe-le-mans', 'bathurst'],
};
const TIER_LABEL: Record<ChampionshipState['tier'], string> = {
  ROOKIE: '新秀杯 // ROOKIE',
  MASTER: '大师杯 // MASTER',
  LEGEND: '传奇杯 // LEGEND',
};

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
  private readonly carListEl = mustGet('car-list');
  private readonly carGroupTabsEl = mustGet('car-group-tabs');
  private readonly vehicleProfileEl = mustGet('vehicle-profile');
  private readonly garageProfileEl = mustGet('garage-profile');
  private readonly carStatsEl = mustGet('car-stats');
  private readonly menuCoinsEl = mustGet('menu-coins');
  private readonly currentTrackThumb = mustGet<HTMLCanvasElement>('current-track-thumb');
  private readonly currentTrackNameEl = mustGet('current-track-name');
  private readonly currentTrackMetaEl = mustGet('current-track-meta');
  private readonly currentTrackRecordEl = mustGet('current-track-record');
  private readonly currentTrackCardEl = mustGet<HTMLButtonElement>('current-track-card');
  private readonly worldMapButton = mustGet<HTMLButtonElement>('btn-world-map');
  private readonly worldMapModal = mustGet('world-map-modal');
  private readonly worldMapFiltersEl = mustGet('world-map-filters');
  private readonly worldMapCanvas = mustGet<HTMLCanvasElement>('world-map-canvas');
  private readonly worldProfileCanvas = mustGet<HTMLCanvasElement>('world-profile-track');
  private readonly worldProfileContinentEl = mustGet('world-profile-continent');
  private readonly worldProfileNameEl = mustGet('world-profile-name');
  private readonly worldProfileCountryEl = mustGet('world-profile-country');
  private readonly worldProfileTagsEl = mustGet('world-profile-tags');
  private readonly worldProfileHistoryEl = mustGet('world-profile-history');
  private readonly worldProfileBestEl = mustGet('world-profile-best');
  private readonly worldConfirmBtn = mustGet<HTMLButtonElement>('btn-world-confirm');
  private readonly worldMapCloseBtn = mustGet<HTMLButtonElement>('btn-world-map-close');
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
  private readonly cosmeticShopEl = mustGet('cosmetic-shop');
  private readonly chipShopEl = mustGet('chip-shop');
  private readonly garageStatsEl = mustGet('garage-stats');
  private readonly underglowSwatchesEl = mustGet('underglow-swatches');
  private readonly wheelStyleEl = mustGet('wheel-style-options');
  private readonly flameStyleEl = mustGet('flame-style-options');
  private readonly tuneGripEl = mustGet<HTMLInputElement>('tune-grip');
  private readonly tuneSpeedEl = mustGet<HTMLInputElement>('tune-speed');
  private readonly tuneGripValueEl = mustGet('tune-grip-value');
  private readonly tuneSpeedValueEl = mustGet('tune-speed-value');
  private readonly menuToastEl = mustGet('menu-toast');
  private readonly flashEl = mustGet('fx-flash');
  private readonly lightningEl = mustGet('fx-lightning');
  private readonly ghostToggleEl = mustGet<HTMLButtonElement>('btn-ghost');
  private readonly ghostToggleStateEl = mustGet('ghost-toggle-state');
  private readonly modeRulesTitleEl = mustGet('mode-rules-title');
  private readonly modeRulesTextEl = mustGet('mode-rules-text');
  private readonly sparkSystem = new SparkParticles();
  private readonly celebration = new CelebrationSystem(this.scene);
  private raceStarter: RaceStarter | null = null;
  private victoryCelebrated = false;
  private readonly weatherSystem = new WeatherSystem();
  private readonly dailyManager = new DailyBountyManager(this.save);
  private readonly dailyModal = mustGet('daily-modal');
  private readonly dailyListEl = mustGet('daily-list');
  private readonly dailyDateEl = mustGet('daily-date');
  private readonly dailyBadgeEl = mustGet('daily-badge');
  private readonly challengeModal = mustGet('challenge-modal');
  private readonly challengeCodeEl = mustGet<HTMLTextAreaElement>('challenge-code');
  private readonly challengeStatusEl = mustGet('challenge-status');
  private readonly photoOverlay = mustGet('photo-overlay');
  private readonly photoCaptureBtn = mustGet<HTMLButtonElement>('photo-capture');
  private readonly photoExitBtn = mustGet<HTMLButtonElement>('photo-exit');
  private readonly finishCinematicEl = mustGet('finish-cinematic');
  private readonly victoryBannerEl = mustGet('victory-banner');
  private readonly onlineModalEl = mustGet('online-modal');
  private readonly onlineRoomEl = mustGet('online-room');
  private readonly onlineRoomCodeEl = mustGet('online-room-code');
  private readonly onlineStatusEl = mustGet('online-status');
  private readonly onlineCodeInput = mustGet<HTMLInputElement>('online-code-input');
  private readonly onlineCreateBtn = mustGet<HTMLButtonElement>('btn-online-create');
  private readonly onlineJoinBtn = mustGet<HTMLButtonElement>('btn-online-join');
  private readonly onlineStartBtn = mustGet<HTMLButtonElement>('btn-online-start');
  private readonly onlineCloseBtn = mustGet<HTMLButtonElement>('btn-online-close');
  private readonly onlineHudEl = mustGet('online-hud');
  private readonly onlineRivalLapEl = mustGet('online-rival-lap');
  private readonly onlineRivalGapEl = mustGet('online-rival-gap');
  private readonly onlineResultEl = mustGet('online-result');
  private readonly champNextBtn = mustGet<HTMLButtonElement>('btn-champ-next');

  private hud!: HudManager;
  private trackView!: TrackView;
  private carMesh!: CarMesh;
  private physics!: VehiclePhysics;
  private carMesh2: CarMesh | null = null;
  private physics2: VehiclePhysics | null = null;
  private cameraRig2: CameraRig | null = null;
  private readonly player2Paint = '#ff2a85';
  private trackConfig!: TrackConfig;
  private carConfig!: CarConfig;

  private race: RaceManager | null = null;
  private state: GameState = 'MENU';
  private selectedMode: GameMode = initialMode;
  private selectedTrackId = initialTrack.id;
  private mapFilter: 'ALL' | TrackContinent = 'ALL';
  private mapSelectedTrackId = initialTrack.id;
  private selectedCarId = this.save.selectedCarId;
  private playerPaint = this.save.selectedColor;
  private weather: WeatherType = this.save.weather;
  private garageCarId: string | null = null;
  private garagePaint = '';
  private garagePreviewMesh: CarMesh | null = null;
  private garagePreviewAngle = 0;
  private previewChip: ChipId | null = null;
  private activeCarGroup: CarGroup = 'STREET';
  private readonly equippedChips = new Set<ChipId>();
  private online: OnlineDuel | null = null;
  private onlineHost = false;
  private onlineLaunching = false;
  private onlineRemoteInfo: DuelRacerInfo | null = null;
  private onlineRemoteMesh: CarMesh | null = null;
  private onlineRemoteState: DuelRemoteState | null = null;
  private onlineLocalFinishMs: number | null = null;
  private onlineRemoteFinishMs: number | null = null;
  private ghostEnabled = true;
  private paused = false;
  private photoMode = false;
  private photoYaw = 0;
  private photoPitch = 0.28;
  private photoDistance = 9;
  private photoDragging = false;
  private photoLastX = 0;
  private photoLastY = 0;
  private finishCinematic = false;
  private finishCinematicStart = 0;
  private elapsed = 0;
  private accumulator = 0;
  private lastFrame = 0;
  private resultsTimer: number | null = null;
  private menuToastTimer: number | null = null;
  private readonly trackPaths = new Map<string, TrackPath>();
  private hemiLight!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private warmLight!: THREE.PointLight;
  private hemiBaseIntensity = 1.1;
  private keyBaseIntensity = 1.35;
  private lightningTimer = 0;
  private lightningFlash = 0;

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
    this.scene.add(this.weatherSystem.object);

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
    this.hud.onChampNext = () => this.startNextChampionship();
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
      // Tall, narrow studio softboxes create the long flowing highlights on
      // the bodywork; the coloured panels add a subtle cyber edge.
      { color: '#fff6e8', x: -31, y: 10, z: 3, sx: 0.2, sy: 2.5 },
      { color: '#eef8ff', x: 31, y: 10, z: 3, sx: 0.2, sy: 2.5 },
      { color: '#ffffff', x: -12, y: 27, z: 6, sx: 2.7, sy: 0.2 },
      { color: '#fff1d6', x: 13, y: 27, z: -2, sx: 2.4, sy: 0.18 },
      { color: '#f2fbff', x: 0, y: 24, z: -24, sx: 2.2, sy: 0.16 },
      { color: '#00f0ff', x: -26, y: 6, z: -18, sx: 0.7, sy: 1.1 },
      { color: '#ff2a85', x: 26, y: 5, z: -14, sx: 0.65, sy: 0.9 },
      { color: '#7c4dff', x: 3, y: 13, z: 28, sx: 1.1, sy: 0.6 },
      { color: '#ffbe0b', x: -22, y: -3, z: 22, sx: 0.7, sy: 0.42 },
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

    const studioFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(90, 90),
      new THREE.MeshBasicMaterial({ color: '#3b414d', side: THREE.DoubleSide }),
    );
    studioFloor.rotation.x = -Math.PI / 2;
    studioFloor.position.y = -7;
    envScene.add(studioFloor);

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
    this.keyLight = key;

    const rim = new THREE.DirectionalLight('#00f0ff', 1.5);
    rim.position.set(-320, 160, 260);
    this.scene.add(rim);
    this.rimLight = rim;

    const warm = new THREE.PointLight('#ff2a85', 18, 280, 1.8);
    warm.position.set(0, 18, -160);
    this.scene.add(warm);
    this.warmLight = warm;
  }

  private get weatherGrip(): number {
    return this.weather === 'HEAVY_RAIN' ? 0.86 : 1;
  }

  private applyTrackTheme(track: TrackConfig): void {
    const wet = this.weather === 'HEAVY_RAIN';
    const sunset = this.weather === 'SUNSET_CLEAR';
    const daylight = this.weather === 'DAYLIGHT_CLEAR';
    const sky = daylight
      ? '#bae6fd'
      : sunset
        ? '#2b1055'
        : wet
          ? '#0f172a'
          : '#050814';
    const fog = daylight
      ? '#cfe8f7'
      : sunset
        ? '#8b4a3f'
        : wet
          ? '#0f172a'
          : '#050814';
    this.scene.fog = new THREE.FogExp2(
      fog,
      daylight ? 0.00032 : sunset ? 0.0009 : wet ? 0.0022 : 0.00135,
    );
    this.scene.background = new THREE.Color(sky);
    this.hemiLight.color.set(
      daylight ? '#e0f2fe' : sunset ? '#ffbc78' : wet ? '#2b3a50' : '#0a1122',
    );
    this.hemiLight.groundColor.set(
      daylight ? '#65744f' : sunset ? '#4b1d2f' : wet ? '#0f172a' : '#050814',
    );
    this.hemiBaseIntensity = daylight ? 1.55 : sunset ? 1.8 : wet ? 1.0 : 0.86;
    this.hemiLight.intensity = this.hemiBaseIntensity;
    this.keyLight.color.set(
      daylight ? '#fff8e8' : sunset ? '#ffcf91' : wet ? '#a8c2de' : '#b8d5ff',
    );
    this.keyBaseIntensity = daylight ? 2.2 : sunset ? 1.8 : wet ? 1.3 : 1.0;
    this.keyLight.intensity = this.keyBaseIntensity;
    this.rimLight.color.set(
      daylight ? '#dff4ff' : sunset ? '#ff8b4c' : wet ? '#6b9bbf' : track.neonColor,
    );
    this.rimLight.intensity = daylight ? 0.55 : sunset ? 1.1 : wet ? 0.95 : 1.55;
    this.warmLight.color.set(
      daylight ? '#ffe8b0' : sunset ? '#ff7b00' : wet ? '#4c7298' : track.neonColor,
    );
    this.warmLight.intensity = daylight ? 6 : sunset ? 30 : wet ? 9 : 16;
    this.renderer.toneMappingExposure = daylight ? 1.0 : sunset ? 1.2 : wet ? 1.08 : 1.04;
    if ('environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = daylight
        ? 1.2
        : sunset
          ? 0.92
          : wet
            ? 0.76
            : 0.7;
    }
    this.lightningTimer = wet ? 12 + Math.random() * 6 : 0;
    this.lightningFlash = 0;
    this.lightningEl.style.opacity = '0';
    this.trackView?.setWeather(this.weather);
    this.weatherSystem.setWeather(this.weather);
    this.applyCarWeather();
    applyCssTheme(
      daylight ? '#38bdf8' : sunset ? '#ff9a4a' : wet ? '#7fb8ff' : track.neonColor,
    );
    document.body.classList.toggle('weather-daylight', daylight);
    document.body.classList.toggle('weather-sunset', sunset);
    document.body.classList.toggle('weather-storm', wet);
    document.body.classList.toggle('weather-midnight', !daylight && !sunset && !wet);
  }

  private buildSession(track: TrackConfig, car: CarConfig, paint: string): void {
    this.disposeSplitPlayers();
    this.disposeOnlineRemote();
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

    this.carMesh = new CarMesh(car, this.currentCarMeshOptions(paint));
    this.scene.add(this.carMesh.group, this.carMesh.effectsRoot);

    this.physics = new VehiclePhysics(
      this.trackView.path,
      car,
      this.save.getUpgrades(car.id),
      this.save.proTuning,
    );
    this.physics.setSurfaceGrip(this.weatherGrip);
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
      this.race?.onPlayerWallHit(intensity);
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
      this.save.proTuning,
    );
    this.physics.setSurfaceGrip(this.weatherGrip);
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
    mustGet('btn-daily').addEventListener('click', () => this.openDaily());
    mustGet('btn-challenge').addEventListener('click', () => this.openChallenge());
    mustGet('daily-close').addEventListener('click', () => this.closeDaily());
    mustGet('challenge-close').addEventListener('click', () => this.closeChallenge());
    document
      .querySelectorAll<HTMLElement>('[data-close-daily]')
      .forEach((el) => el.addEventListener('click', () => this.closeDaily()));
    document
      .querySelectorAll<HTMLElement>('[data-close-challenge]')
      .forEach((el) => el.addEventListener('click', () => this.closeChallenge()));
    this.dailyListEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('.daily-claim');
      const id = target?.dataset.claim;
      if (id) this.claimDaily(id);
    });
    mustGet('challenge-copy').addEventListener('click', () => this.copyChallengeCode());
    mustGet('challenge-load').addEventListener('click', () => this.loadChallengeCode());
    this.champNextBtn.addEventListener('click', () => this.startNextChampionship());
    mustGet('btn-photo').addEventListener('click', () => this.startPhotoMode());
    this.photoCaptureBtn.addEventListener('click', () => this.capturePhoto());
    this.photoExitBtn.addEventListener('click', () => this.stopPhotoMode());
    const photoCanvas = this.renderer.domElement;
    photoCanvas.addEventListener('pointerdown', (event) => {
      if (!this.photoMode) return;
      this.photoDragging = true;
      this.photoLastX = event.clientX;
      this.photoLastY = event.clientY;
      photoCanvas.setPointerCapture(event.pointerId);
    });
    photoCanvas.addEventListener('pointermove', (event) => {
      if (!this.photoMode || !this.photoDragging) return;
      const dx = event.clientX - this.photoLastX;
      const dy = event.clientY - this.photoLastY;
      this.photoLastX = event.clientX;
      this.photoLastY = event.clientY;
      this.photoYaw -= dx * 0.006;
      this.photoPitch = THREE.MathUtils.clamp(
        this.photoPitch + dy * 0.004,
        -0.05,
        0.95,
      );
    });
    const endPhotoDrag = (): void => {
      this.photoDragging = false;
    };
    photoCanvas.addEventListener('pointerup', endPhotoDrag);
    photoCanvas.addEventListener('pointercancel', endPhotoDrag);
    photoCanvas.addEventListener(
      'wheel',
      (event) => {
        if (!this.photoMode) return;
        event.preventDefault();
        this.photoDistance = THREE.MathUtils.clamp(
          this.photoDistance + event.deltaY * 0.008,
          3.5,
          24,
        );
      },
      { passive: false },
    );
    this.ghostToggleEl.addEventListener('click', () => this.toggleGhost());
    document.querySelectorAll<HTMLButtonElement>('.weather-btn').forEach((button) => {
      button.addEventListener('click', () => {
        const weather = button.dataset.weather as WeatherType | undefined;
        if (weather) this.setWeather(weather);
      });
    });

    document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((button) => {
      button.addEventListener('click', () => {
        const mode = button.dataset.mode;
        if (mode && mode in MODE_RULES) this.setMode(mode as GameMode);
      });
    });

    this.currentTrackCardEl.addEventListener('click', () => this.openWorldMap());
    this.worldMapButton.addEventListener('click', () => this.openWorldMap());
    this.worldMapCloseBtn.addEventListener('click', () => this.closeWorldMap());
    document
      .querySelector<HTMLElement>('[data-close-worldmap]')
      ?.addEventListener('click', () => this.closeWorldMap());
    this.worldMapFiltersEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('.world-map-filter');
      const filter = target?.dataset.continent as 'ALL' | TrackContinent | undefined;
      if (!filter) return;
      this.mapFilter = filter;
      this.renderWorldMapFilters();
      this.drawWorldMap();
    });
    this.worldMapCanvas.addEventListener('click', (event) => {
      const rect = this.worldMapCanvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const picked = this.pickWorldTrack(x, y);
      if (picked) this.selectWorldTrack(picked.id);
    });
    this.worldConfirmBtn.addEventListener('click', () => {
      this.selectTrack(this.mapSelectedTrackId);
      this.closeWorldMap();
    });

    this.carGroupTabsEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('.car-group-tab');
      const group = target?.dataset.carGroup as CarGroup | undefined;
      if (!group) return;
      this.activeCarGroup = group;
      this.renderCarCards();
    });
    this.carListEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.car-card');
      if (!target || !target.dataset.car) return;
      const carId = target.dataset.car;
      if (this.save.isCarUnlocked(carId)) this.selectCar(carId);
      else this.openGarage(carId);
    });

    this.upgradeListEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('.upgrade-buy');
      const key = target?.dataset.upgrade as UpgradeKeyLike | undefined;
      if (key) this.buyUpgrade(key);
    });
    this.cosmeticShopEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('.cosmetic-option');
      const id = target?.dataset.cosmetic as CosmeticId | undefined;
      if (id) this.buyCosmetic(id);
    });
    this.chipShopEl.addEventListener('click', (event) => {
      const confirm = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-confirm-chip]');
      if (confirm) {
        this.confirmChip();
        return;
      }
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('.chip-card');
      const id = target?.dataset.chip as ChipId | undefined;
      if (id) this.previewChipForRedeem(id);
    });
    this.garageCarTabsEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.garage-tab');
      const carId = target?.dataset.carTab;
      if (carId) this.selectGarageCar(carId);
    });
    this.onlineCreateBtn.addEventListener('click', () => this.createOnlineRoom());
    this.onlineJoinBtn.addEventListener('click', () => this.joinOnlineRoom());
    this.onlineStartBtn.addEventListener('click', () => this.beginOnlineDuel());
    this.onlineCloseBtn.addEventListener('click', () => this.closeOnlineLobby());
    document
      .querySelector<HTMLElement>('[data-close-online]')
      ?.addEventListener('click', () => this.closeOnlineLobby());
    this.onlineCodeInput.addEventListener('input', () => {
      this.onlineCodeInput.value = this.onlineCodeInput.value.replace(/\D/g, '').slice(0, 4);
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

    this.underglowSwatchesEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.style-option');
      const color = target?.dataset.underglow;
      if (color) this.applyUnderglow(color);
    });
    this.wheelStyleEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.style-option');
      const style = target?.dataset.wheel as WheelStyle | undefined;
      if (style) this.applyWheelStyle(style);
    });
    this.flameStyleEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('.style-option');
      const color = target?.dataset.flame as FlameColor | undefined;
      if (color) this.applyFlameColor(color);
    });
    this.tuneGripEl.addEventListener('input', () => this.applyProTuning());
    this.tuneSpeedEl.addEventListener('input', () => this.applyProTuning());

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Escape') {
        if (this.photoMode) {
          event.preventDefault();
          this.stopPhotoMode();
          return;
        }
        if (!this.dailyModal.classList.contains('is-hidden')) {
          event.preventDefault();
          this.closeDaily();
          return;
        }
        if (!this.challengeModal.classList.contains('is-hidden')) {
          event.preventDefault();
          this.closeChallenge();
          return;
        }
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
    const aspect = window.innerWidth / window.innerHeight;
    this.cameraRig.setAspect(this.selectedMode === 'SPLIT_SCREEN' ? aspect / 2 : aspect);
    this.cameraRig2?.setAspect(aspect / 2);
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

    this.renderCurrentTrackCard();
    const rules = MODE_RULES[this.selectedMode];
    this.modeRulesTitleEl.textContent = rules.title;
    const championship = this.save.championship;
    this.modeRulesTextEl.textContent =
      this.selectedMode === 'CHAMPIONSHIP'
        ? `${rules.text} 当前：${TIER_LABEL[championship.tier]} · 第 ${championship.currentRound + 1}/3 站。`
        : rules.text;
    this.startModeLabel.textContent =
      this.selectedMode === 'AI_RACE'
        ? `AI 排位赛 · 6 车`
        : this.selectedMode === 'ELIMINATION'
          ? `淘汰赛 · 20 秒淘汰`
          : this.selectedMode === 'DRIFT_ATTACK'
            ? `漂移积分王 · ${this.trackConfig.laps} 圈`
            : this.selectedMode === 'HOT_PURSUIT'
              ? `警车通缉令 · 逃脱`
              : this.selectedMode === 'CHAMPIONSHIP'
                ? `生涯锦标赛 · 第 ${this.save.championship.currentRound + 1} 站`
                : this.selectedMode === 'SPLIT_SCREEN'
                  ? `同屏双人 · ${this.trackConfig.laps} 圈`
                  : this.selectedMode === 'ONLINE_1V1'
                    ? '跨屏联机 · 房间对战'
                    : `计时赛 · ${this.trackConfig.laps} 圈`;

    this.ghostToggleEl.classList.toggle('is-hidden', this.selectedMode !== 'TIME_TRIAL');
    this.ghostToggleEl.classList.toggle('is-off', !this.ghostEnabled);
    this.ghostToggleEl.setAttribute('aria-pressed', String(this.ghostEnabled));
    this.ghostToggleStateEl.textContent = this.ghostEnabled
      ? '开启 // ON'
      : '关闭 // OFF';
    document.querySelectorAll<HTMLButtonElement>('.weather-btn').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.weather === this.weather);
    });

    this.renderChips();
    this.renderCarCards();
    this.renderCarStats();
    const dailyClaimable = this.dailyManager.claimableCount;
    this.dailyBadgeEl.textContent = String(dailyClaimable);
    this.dailyBadgeEl.classList.toggle('is-hidden', dailyClaimable === 0);

    if (!this.garageModal.classList.contains('is-hidden') && this.garageCarId) {
      this.renderGarage();
    }
  }

  private renderCurrentTrackCard(): void {
    const track = getTrackById(this.selectedTrackId);
    this.currentTrackNameEl.textContent = track.nameZh ?? track.name;
    this.currentTrackMetaEl.textContent = `${track.country ?? ''} · ${track.laps} 圈 · ${track.tags?.[0] ?? '街头竞速'}`;
    const record = this.save.getBestLap(track.id);
    this.currentTrackRecordEl.textContent = `纪录 ${record ? formatTimeMs(record.timeMs) : '--:--.---'}`;
    this.drawTrackThumb(this.currentTrackThumb, track);
  }

  private openWorldMap(): void {
    if (this.state !== 'MENU') return;
    if (this.selectedMode === 'CHAMPIONSHIP') {
      this.showMenuToast('锦标赛赛道由赛程决定 // FIXED BY CHAMPIONSHIP');
      return;
    }
    this.mapSelectedTrackId = this.selectedTrackId;
    this.mapFilter = 'ALL';
    this.worldMapModal.classList.remove('is-hidden');
    this.renderWorldMapFilters();
    this.drawWorldMap();
    this.renderWorldTrackProfile(getTrackById(this.mapSelectedTrackId));
  }

  private closeWorldMap(): void {
    this.worldMapModal.classList.add('is-hidden');
  }

  private renderWorldMapFilters(): void {
    const filters: Array<{ id: 'ALL' | TrackContinent; label: string }> = [
      { id: 'ALL', label: '全部' },
      ...TRACK_CONTINENT_ORDER.map((continent) => ({
        id: continent,
        label: TRACK_CONTINENT_LABELS[continent],
      })),
    ];
    this.worldMapFiltersEl.innerHTML = filters
      .map(
        (filter) =>
          `<button class="world-map-filter ${filter.id === this.mapFilter ? 'is-active' : ''}" type="button" data-continent="${filter.id}">${filter.label}</button>`,
      )
      .join('');
  }

  private drawWorldMap(): void {
    const canvas = this.worldMapCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(320, Math.floor(rect.width));
    const height = Math.max(240, Math.floor(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const ocean = ctx.createLinearGradient(0, 0, 0, height);
    ocean.addColorStop(0, '#04101d');
    ocean.addColorStop(1, '#070517');
    ctx.fillStyle = ocean;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(0, 240, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const x = (width / 8) * i;
      const y = (height / 6) * i;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const project = (lat: number, lng: number): { x: number; y: number } => ({
      x: ((lng + 180) / 360) * width,
      y: ((90 - lat) / 180) * height,
    });
    const drawContinent = (points: Array<[number, number]>, fill: string): void => {
      ctx.beginPath();
      points.forEach(([lng, lat], index) => {
        const p = project(lat, lng);
        if (index === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.5)';
      ctx.lineWidth = 1.2;
      ctx.shadowColor = 'rgba(0, 240, 255, 0.35)';
      ctx.shadowBlur = 12;
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
    };
    drawContinent(
      [
        [-168, 66], [-140, 71], [-100, 73], [-62, 60], [-55, 49], [-70, 26],
        [-98, 18], [-116, 30], [-132, 48], [-158, 56],
      ],
      'rgba(18, 56, 75, 0.78)',
    );
    drawContinent(
      [
        [-80, 11], [-61, 10], [-35, -6], [-45, -25], [-54, -39], [-69, -55],
        [-78, -34], [-82, -10],
      ],
      'rgba(18, 56, 75, 0.78)',
    );
    drawContinent(
      [
        [-10, 36], [0, 58], [22, 70], [48, 62], [56, 48], [38, 40], [18, 35],
      ],
      'rgba(18, 56, 75, 0.78)',
    );
    drawContinent(
      [
        [-18, 35], [8, 37], [34, 31], [46, 12], [35, -14], [18, -35], [1, -30],
        [-15, -2],
      ],
      'rgba(18, 56, 75, 0.78)',
    );
    drawContinent(
      [
        [28, 70], [90, 76], [148, 67], [180, 50], [145, 10], [112, 1],
        [76, 8], [55, 24], [40, 40],
      ],
      'rgba(18, 56, 75, 0.78)',
    );
    drawContinent(
      [
        [112, -10], [150, -9], [156, -37], [132, -46], [114, -28],
      ],
      'rgba(18, 56, 75, 0.78)',
    );
    drawContinent(
      [
        [-180, -62], [-120, -60], [-60, -64], [0, -60], [60, -64], [120, -60],
        [180, -62], [180, -90], [-180, -90],
      ],
      'rgba(40, 78, 92, 0.64)',
    );

    const palette: Record<TrackContinent, string> = {
      EUROPE: '#5ee7ff',
      ASIA: '#ffd36a',
      NORTH_AMERICA: '#ff6aa2',
      SOUTH_AMERICA: '#9bff6a',
      OCEANIA: '#c98bff',
      AFRICA: '#ff9b4d',
      ANTARCTICA: '#c8fbff',
    };
    const visible = this.mapFilter === 'ALL'
      ? TRACKS
      : TRACKS.filter((track) => track.continent === this.mapFilter);
    for (const track of visible) {
      if (!track.location) continue;
      const point = project(track.location.lat, track.location.lng);
      const color = palette[track.continent ?? 'EUROPE'];
      const selected = track.id === this.mapSelectedTrackId;
      ctx.beginPath();
      ctx.arc(point.x, point.y, selected ? 8 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = selected ? 24 : 12;
      ctx.fill();
      ctx.shadowBlur = 0;
      if (selected) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 13, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = '600 13px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(track.nameZh ?? track.name, point.x, point.y - 20);
      }
    }
    this.worldMapCanvas.dataset.width = String(width);
    this.worldMapCanvas.dataset.height = String(height);
  }

  private pickWorldTrack(x: number, y: number): TrackConfig | null {
    const width = Number(this.worldMapCanvas.dataset.width ?? this.worldMapCanvas.clientWidth);
    const height = Number(this.worldMapCanvas.dataset.height ?? this.worldMapCanvas.clientHeight);
    const visible = this.mapFilter === 'ALL'
      ? TRACKS
      : TRACKS.filter((track) => track.continent === this.mapFilter);
    let best: TrackConfig | null = null;
    let bestDistance = 20;
    for (const track of visible) {
      if (!track.location) continue;
      const px = ((track.location.lng + 180) / 360) * width;
      const py = ((90 - track.location.lat) / 180) * height;
      const distance = Math.hypot(px - x, py - y);
      if (distance < bestDistance) {
        best = track;
        bestDistance = distance;
      }
    }
    return best;
  }

  private selectWorldTrack(trackId: string): void {
    const track = getTrackById(trackId);
    this.mapSelectedTrackId = track.id;
    this.renderWorldTrackProfile(track);
    this.drawWorldMap();
  }

  private renderWorldTrackProfile(track: TrackConfig): void {
    this.worldProfileNameEl.textContent = track.nameZh ?? track.name;
    this.worldProfileContinentEl.textContent = track.continent
      ? TRACK_CONTINENT_LABELS[track.continent]
      : '世界赛道';
    this.worldProfileCountryEl.textContent = track.country ?? '--';
    this.worldProfileTagsEl.innerHTML = (track.tags ?? [])
      .map((tag) => `<span>${tag}</span>`)
      .join('');
    this.worldProfileHistoryEl.textContent = track.history ?? '';
    const record = this.save.getBestLap(track.id);
    this.worldProfileBestEl.textContent = record ? formatTimeMs(record.timeMs) : '--:--.---';
    this.worldConfirmBtn.classList.toggle('is-current', track.id === this.selectedTrackId);
    this.worldConfirmBtn.querySelector('.btn-label')!.textContent =
      track.id === this.selectedTrackId ? '当前已选择' : '确认选择此赛道';
    this.drawTrackThumb(this.worldProfileCanvas, track);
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
    const width = canvas.width;
    const height = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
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
    const pad = Math.max(8, Math.round(Math.min(width, height) * 0.08));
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
    ctx.lineWidth = Math.max(4, width * 0.03);
    ctx.stroke();
    ctx.strokeStyle = track.neonColor;
    ctx.lineWidth = Math.max(1.4, width * 0.008);
    ctx.shadowColor = track.neonColor;
    ctx.shadowBlur = Math.max(5, width * 0.03);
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
    this.carGroupTabsEl.innerHTML = CAR_GROUP_ORDER.map((group) => {
      const active = group === this.activeCarGroup ? 'is-active' : '';
      return `<button class="car-group-tab ${active}" type="button" data-car-group="${group}">${CAR_GROUP_LABELS[group]}</button>`;
    }).join('');
    this.carListEl.innerHTML = CARS.filter(
      (car) =>
        car.group === this.activeCarGroup &&
        (!car.hidden || this.save.isCarUnlocked(car.id)),
    ).map((car) => {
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
    this.renderVehicleProfile(this.carConfig, this.vehicleProfileEl);
  }

  private renderVehicleProfile(
    car: CarConfig,
    target: HTMLElement,
  ): void {
    target.innerHTML = `
      <div class="vehicle-profile-head">
        <span>车辆档案 // VEHICLE PROFILE</span>
        <em>${CAR_GROUP_LABELS[car.group]}</em>
      </div>
      <div class="vehicle-profile-badge">${car.advantageTag}</div>
      <p>${car.description}</p>
      <div class="vehicle-profile-rec">推荐赛道 · ${car.recommendedTracks.join(' · ')}</div>
    `;
  }

  private renderCarStats(): void {
    const upgrades = this.save.getUpgrades(this.carConfig.id);
    const stats = resolveCarStats(this.carConfig, upgrades, this.save.proTuning);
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
    if (mode !== 'SPLIT_SCREEN') this.disposeSplitPlayers();
    if (mode !== 'ONLINE_1V1') this.closeOnlineLobby();
    if (mode === 'CHAMPIONSHIP') this.syncChampionshipTrack();
    this.renderMenu();
  }

  private championshipTrackId(): string {
    const state = this.save.championship;
    const tracks = CHAMPIONSHIP_TRACKS[state.tier];
    return tracks[Math.min(2, Math.max(0, state.currentRound))] ?? tracks[0]!;
  }

  private syncChampionshipTrack(): void {
    if (this.selectedMode !== 'CHAMPIONSHIP') return;
    const track = getTrackById(this.championshipTrackId());
    if (this.selectedTrackId !== track.id) {
      this.selectedTrackId = track.id;
      this.buildSession(track, this.carConfig, this.playerPaint);
    }
  }

  private updateChampionshipAfterRace(result: RaceResult): void {
    const state = this.save.championship;
    const standings = this.race?.getStandings() ?? [];
    const next: ChampionshipState = {
      ...state,
      standings: { ...state.standings },
    };
    for (const entry of standings) {
      const points = CHAMPIONSHIP_POINTS[Math.min(entry.position - 1, CHAMPIONSHIP_POINTS.length - 1)] ?? 0;
      next.standings[entry.id] = (next.standings[entry.id] ?? 0) + points;
    }
    const playerEntry = standings.find((entry) => entry.isPlayer);
    const playerPoints = CHAMPIONSHIP_POINTS[Math.min((playerEntry?.position ?? 1) - 1, CHAMPIONSHIP_POINTS.length - 1)] ?? 0;
    result.championshipPoints = playerPoints;
    result.championshipRound = state.currentRound + 1;
    result.championshipTier = state.tier;
    result.championshipComplete = false;
    result.championshipWon = false;

    if (state.currentRound < 2) {
      next.currentRound = state.currentRound + 1;
      this.save.setChampionship(next);
      return;
    }

    result.championshipComplete = true;
    const values = Object.values(next.standings);
    const best = values.length > 0 ? Math.max(...values) : 0;
    const won = (playerEntry ? next.standings.player ?? playerPoints : playerPoints) >= best;
    result.championshipWon = won;
    if (won) {
      if (state.tier === 'ROOKIE') {
        next.tier = 'MASTER';
        next.currentRound = 0;
        next.standings = {};
      } else if (state.tier === 'MASTER') {
        next.tier = 'LEGEND';
        next.currentRound = 0;
        next.standings = {};
      } else {
        this.save.grantCar('apex-proto');
        result.championshipUnlocked = true;
        next.currentRound = 0;
        next.standings = {};
      }
    } else {
      next.currentRound = 0;
      next.standings = {};
    }
    this.save.setChampionship(next);
  }

  private startNextChampionship(): void {
    if (this.selectedMode !== 'CHAMPIONSHIP') return;
    this.hud.hideResults();
    this.syncChampionshipTrack();
    this.startRace();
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

  private setWeather(weather: WeatherType): void {
    if (this.state !== 'MENU') return;
    if (this.weather === weather) return;
    this.weather = weather;
    this.save.setWeather(weather);
    this.physics?.setSurfaceGrip(this.weatherGrip);
    this.applyTrackTheme(this.trackConfig);
    this.renderMenu();
    const label =
      weather === 'DAYLIGHT_CLEAR'
        ? '白昼 // DAYLIGHT'
        : weather === 'HEAVY_RAIN'
          ? '暴雨 // HEAVY RAIN'
          : weather === 'SUNSET_CLEAR'
            ? '黄昏 // SUNSET'
            : '午夜 // MIDNIGHT';
    this.showMenuToast(`天气切换：${label}`);
  }

  private currentCarMeshOptions(paint: string): CarMeshOptions {
    const visual = this.save.visualCustom;
    return {
      primaryColor: paint,
      accentColor: accentFor(paint),
      underglowColor: visual.underglowColor,
      wheelStyle: visual.wheelStyle,
      flameColor: visual.flameColor,
      headlights: this.weather === 'MIDNIGHT_NEON',
      nightMode:
        this.weather === 'MIDNIGHT_NEON' || this.weather === 'HEAVY_RAIN',
      neonTrail: this.save.cosmetics.neonTrail,
      widebodyKit: this.save.cosmetics.widebodyKit,
    };
  }

  private applyCarWeather(): void {
    const midnight = this.weather === 'MIDNIGHT_NEON';
    const night = midnight || this.weather === 'HEAVY_RAIN';
    this.carMesh?.setHeadlights(midnight);
    this.carMesh?.setUnderglowBoost(midnight ? 1.7 : 1);
    this.carMesh?.setNightMode(night);
    this.garagePreviewMesh?.setHeadlights(midnight);
    this.garagePreviewMesh?.setUnderglowBoost(midnight ? 1.7 : 1);
    this.garagePreviewMesh?.setNightMode(night);
  }

  private updateLightning(dt: number): void {
    if (this.weather !== 'HEAVY_RAIN') {
      if (this.lightningFlash > 0) {
        this.lightningFlash = 0;
        this.lightningEl.style.opacity = '0';
        this.hemiLight.intensity = this.hemiBaseIntensity;
        this.keyLight.intensity = this.keyBaseIntensity;
      }
      return;
    }
    this.lightningTimer -= dt;
    if (this.lightningTimer <= 0) {
      this.lightningTimer = 12 + Math.random() * 6;
      this.lightningFlash = 0.15;
    }
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt);
      const pulse = this.lightningFlash / 0.15;
      this.hemiLight.intensity = this.hemiBaseIntensity + pulse * 2.4;
      this.keyLight.intensity = this.keyBaseIntensity + pulse * 3.6;
      this.lightningEl.style.opacity = String(0.34 * pulse);
    } else {
      this.hemiLight.intensity = this.hemiBaseIntensity;
      this.keyLight.intensity = this.keyBaseIntensity;
      this.lightningEl.style.opacity = '0';
    }
  }

  private rebuildPlayerCarMesh(): void {
    if (!this.carMesh) return;
    const position = this.physics.position.clone();
    const heading = this.physics.heading;
    const pitch = this.physics.pitch;
    const wasVisible = this.carMesh.group.visible;
    this.scene.remove(this.carMesh.group);
    this.scene.remove(this.carMesh.effectsRoot);
    this.carMesh.dispose();
    this.carMesh = new CarMesh(this.carConfig, this.currentCarMeshOptions(this.playerPaint));
    this.scene.add(this.carMesh.group, this.carMesh.effectsRoot);
    this.carMesh.setTransform(position, heading, pitch);
    this.carMesh.group.visible = wasVisible;
    this.carMesh.effectsRoot.visible = wasVisible;
    this.applyCarWeather();
    this.refreshDebug();
  }

  private refreshGaragePreviewVisual(): void {
    if (this.garageCarId) this.buildGaragePreview();
    this.rebuildPlayerCarMesh();
    this.renderGarage();
    this.renderMenu();
  }

  private applyUnderglow(color: string): void {
    if (this.state !== 'MENU' || !this.garageCarId) return;
    this.save.setUnderglowColor(color);
    this.refreshGaragePreviewVisual();
    this.showMenuToast(`底盘灯已更新 // UNDERGLOW`);
  }

  private applyWheelStyle(style: WheelStyle): void {
    if (this.state !== 'MENU' || !this.garageCarId) return;
    this.save.setWheelStyle(style);
    this.refreshGaragePreviewVisual();
    this.showMenuToast(`轮毂样式已更新 // WHEELS`);
  }

  private applyFlameColor(color: FlameColor): void {
    if (this.state !== 'MENU' || !this.garageCarId) return;
    this.save.setFlameColor(color);
    this.refreshGaragePreviewVisual();
    this.showMenuToast(`氮气尾焰已更新 // FLAME`);
  }

  private applyProTuning(): void {
    if (this.state !== 'MENU') return;
    const tuning = {
      gripVsDrift: Number.parseFloat(this.tuneGripEl.value) || 0,
      accelVsTopSpeed: Number.parseFloat(this.tuneSpeedEl.value) || 0,
    };
    this.save.setProTuning(tuning);
    this.tuneGripValueEl.textContent = tuning.gripVsDrift.toFixed(1);
    this.tuneSpeedValueEl.textContent = tuning.accelVsTopSpeed.toFixed(1);
    if (this.physics) {
      Object.assign(
        this.physics.stats,
        resolveCarStats(this.carConfig, this.save.getUpgrades(this.carConfig.id), tuning),
      );
    }
    this.renderGarage();
    this.renderMenu();
  }

  private selectTrack(trackId: string): void {
    if (this.state !== 'MENU') return;
    if (this.selectedMode === 'CHAMPIONSHIP') {
      this.showMenuToast('锦标赛赛道由赛程决定 // FIXED BY CHAMPIONSHIP');
      return;
    }
    if (trackId === this.selectedTrackId) return;
    const track = getTrackById(trackId);
    if (!this.save.isTrackUnlocked(track.id)) {
      const cost = track.unlockCost ?? 800;
      if (!this.save.spendCoins(cost)) {
        this.showMenuToast(`赛道未解锁 // ${cost} CR REQUIRED`);
        return;
      }
      this.save.unlockTrack(track.id);
      this.showMenuToast(`${track.nameZh ?? track.name} 已解锁 // TRACK UNLOCKED`);
    }
    this.selectedTrackId = track.id;
    this.buildSession(track, this.carConfig, this.playerPaint);
    this.renderMenu();
  }

  private selectCar(carId: string): void {
    if (this.state !== 'MENU' || !this.save.isCarUnlocked(carId)) return;
    if (carId === this.selectedCarId) return;
    const car = getCarById(carId);
    this.activeCarGroup = car.group;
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
    const mesh = new CarMesh(car, this.currentCarMeshOptions(paint));
    mesh.setTransform(this.physics.position, this.physics.heading, this.physics.pitch);
    this.scene.add(mesh.group);
    this.garagePreviewMesh = mesh;
    this.carMesh.group.visible = false;
    this.carMesh.effectsRoot.visible = false;
    this.applyCarWeather();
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
    const tuning = this.save.proTuning;
    const visual = this.save.visualCustom;
    const stats = resolveCarStats(car, upgrades, tuning);
    const paint = this.garagePaint || (car.id === this.selectedCarId ? this.playerPaint : car.primaryColor);

    this.garageCoinsEl.textContent = String(this.save.coins);
    this.garageCarNameEl.textContent = car.name;
    this.garageCarArchEl.textContent = ARCHETYPE_LABEL[car.archetype];
    this.garageLiveNameEl.textContent = car.name;

    this.garageCarTabsEl.innerHTML = CARS.filter(
      (candidate) => !candidate.hidden || this.save.isCarUnlocked(candidate.id),
    ).map((candidate) => {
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
      const price = getUpgradePrice(key, level);
      const maxed = level >= MAX_UPGRADE_LEVEL;
      const cyber = level >= CYBER_UPGRADE_START;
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
        <span class="upgrade-level">${cyber ? '超频 ' : ''}LVL ${level}/${MAX_UPGRADE_LEVEL}</span>
        <button class="upgrade-buy" type="button" data-upgrade="${key}" ${disabled ? 'disabled' : ''}>${buttonText}</button>
      </div>`;
    }).join('');

    this.garageStatsEl.innerHTML = `
      <div class="garage-stat"><span>极速</span><b>${Math.round(stats.maxSpeed * 3.6)} KM/H</b></div>
      <div class="garage-stat"><span>加速</span><b>${stats.acceleration.toFixed(1)} M/S²</b></div>
      <div class="garage-stat"><span>操控</span><b>${stats.handling.toFixed(2)}</b></div>
      <div class="garage-stat"><span>漂移</span><b>${stats.driftFactor.toFixed(2)}</b></div>
    `;
    this.renderVehicleProfile(car, this.garageProfileEl);

    this.underglowSwatchesEl.innerHTML = UNDERGLOW_PRESETS.map(({ value, label }) => {
      const active = value === visual.underglowColor ? 'is-active' : '';
      const swatch =
        value === 'NONE'
          ? 'style="--swatch:#20232b"'
          : `style="--swatch:${value}"`;
      return `<button class="style-option underglow-option ${active}" type="button" data-underglow="${value}" ${swatch}>${label}</button>`;
    }).join('');

    this.wheelStyleEl.innerHTML = WHEEL_STYLES.map(({ value, label }) => {
      const active = value === visual.wheelStyle ? 'is-active' : '';
      return `<button class="style-option ${active}" type="button" data-wheel="${value}">${label}</button>`;
    }).join('');

    this.flameStyleEl.innerHTML = FLAME_STYLES.map(({ value, label, color }) => {
      const active = value === visual.flameColor ? 'is-active' : '';
      return `<button class="style-option flame-option ${active}" type="button" data-flame="${value}" style="--swatch:${color}">${label}</button>`;
    }).join('');

    this.cosmeticShopEl.innerHTML = COSMETIC_ITEMS.map((item) => {
      const owned = this.save.ownsCosmetic(item.id);
      const equipped = item.id === 'neon-trail'
        ? this.save.cosmetics.neonTrail
        : this.save.cosmetics.widebodyKit;
      const active = equipped ? 'is-active' : '';
      const disabled = !owned && this.save.coins < item.cost ? 'disabled' : '';
      const text = !owned
        ? `${item.nameZh} · ${item.cost} CR`
        : equipped
          ? `${item.nameZh} · 已装备`
          : `${item.nameZh} · 装备`;
      return `<button class="style-option cosmetic-option ${active}" type="button" data-cosmetic="${item.id}" ${disabled} title="${item.description}">${text}</button>`;
    }).join('');

    this.tuneGripEl.value = tuning.gripVsDrift.toFixed(1);
    this.tuneSpeedEl.value = tuning.accelVsTopSpeed.toFixed(1);
    this.tuneGripValueEl.textContent = tuning.gripVsDrift.toFixed(1);
    this.tuneSpeedValueEl.textContent = tuning.accelVsTopSpeed.toFixed(1);
  }

  private buyUpgrade(key: UpgradeKeyLike): void {
    if (this.state !== 'MENU' || !this.garageCarId) return;
    const carId = this.garageCarId;
    if (!this.save.isCarUnlocked(carId)) return;
    const upgrades = this.save.getUpgrades(carId);
    const level = upgrades[key];
    if (level >= MAX_UPGRADE_LEVEL) return;
    const price = getUpgradePrice(key, level);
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

  private renderChips(): void {
    const preview = CHIP_DEFS.find((chip) => chip.id === this.previewChip) ?? null;
    const cards = CHIP_DEFS.map((chip) => {
      const equipped = this.equippedChips.has(chip.id);
      const active = this.previewChip === chip.id || equipped ? 'is-active' : '';
      const state = equipped ? '已装备' : `单局 ${chip.cost} CR`;
      return `<button class="chip-card ${active}" type="button" data-chip="${chip.id}">
        <b>${chip.label}</b>
        <span>${state}</span>
        <em>${chip.description}</em>
      </button>`;
    }).join('');
    const prompt = preview
      ? `<div class="chip-preview">
          <div class="chip-preview-copy">
            <b>${preview.label} // ${preview.labelEn}</b>
            <span>${preview.description}</span>
            <em>单局消耗 ${preview.cost} CR · 本局同类芯片仅可兑换一次</em>
          </div>
          <button class="chip-confirm ${this.equippedChips.has(preview.id) ? 'is-equipped' : ''}" type="button" data-confirm-chip="${preview.id}" ${this.equippedChips.has(preview.id) ? 'disabled' : ''}>
            ${this.equippedChips.has(preview.id) ? '已装备 // EQUIPPED' : `确认兑换 // REDEEM (${preview.cost} CR)`}
          </button>
        </div>`
      : '';
    this.chipShopEl.innerHTML = cards + prompt;
  }

  private previewChipForRedeem(id: ChipId): void {
    if (this.state !== 'MENU') return;
    this.previewChip = id;
    this.renderChips();
  }

  private confirmChip(): void {
    if (this.state !== 'MENU' || !this.previewChip) return;
    const id = this.previewChip;
    if (this.equippedChips.has(id)) return;
    const chip = CHIP_DEFS.find((entry) => entry.id === id);
    if (!chip) return;
    if (!this.save.spendCoins(chip.cost)) {
      this.showMenuToast('积分不足 // NOT ENOUGH CREDITS');
      return;
    }
    this.equippedChips.add(id);
    this.previewChip = null;
    this.showMenuToast(`${chip.label} 已装备 // ${chip.labelEn} EQUIPPED`);
    this.renderMenu();
  }

  private buyCosmetic(id: CosmeticId): void {
    if (this.state !== 'MENU') return;
    if (!this.save.ownsCosmetic(id)) {
      if (!this.save.purchaseCosmetic(id)) {
        this.showMenuToast('积分不足 // NOT ENOUGH CREDITS');
        return;
      }
    } else {
      const equipped = id === 'neon-trail'
        ? this.save.cosmetics.neonTrail
        : this.save.cosmetics.widebodyKit;
      this.save.setCosmeticEquipped(id, !equipped);
    }
    this.refreshGaragePreviewVisual();
    const item = COSMETIC_ITEMS.find((entry) => entry.id === id);
    this.showMenuToast(`${item?.nameZh ?? '外观'} 已更新 // COSMETIC`);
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

  private openDaily(): void {
    if (this.state !== 'MENU') return;
    this.renderDaily();
    this.dailyModal.classList.remove('is-hidden');
  }

  private closeDaily(): void {
    this.dailyModal.classList.add('is-hidden');
  }

  private renderDaily(): void {
    const bounties = this.dailyManager.ensureToday();
    this.dailyDateEl.textContent = bounties[0]?.dateKey ?? '--';
    this.dailyListEl.innerHTML = bounties
      .map((bounty) => {
        const progress = Math.min(
          1,
          bounty.currentValue / Math.max(1, bounty.targetValue),
        );
        const complete = bounty.currentValue >= bounty.targetValue;
        const state = bounty.claimed
          ? '已领取 // CLAIMED'
          : complete
            ? '领取 // CLAIM'
            : `${bounty.currentValue}/${bounty.targetValue}`;
        return `<div class="daily-row ${bounty.claimed ? 'is-claimed' : ''}">
          <div class="daily-copy">
            <b>${bounty.descriptionZh} // ${bounty.descriptionEn}</b>
            <span>${bounty.type} · ${bounty.currentValue}/${bounty.targetValue}</span>
            <div class="daily-track"><i style="width:${(progress * 100).toFixed(1)}%"></i></div>
          </div>
          <div class="daily-side">
            <b>+${bounty.rewardCoins} CR</b>
            <button class="daily-claim" type="button" data-claim="${bounty.id}" ${bounty.claimed || !complete ? 'disabled' : ''}>${state}</button>
          </div>
        </div>`;
      })
      .join('');
    const claimable = this.dailyManager.claimableCount;
    this.dailyBadgeEl.textContent = String(claimable);
    this.dailyBadgeEl.classList.toggle('is-hidden', claimable === 0);
  }

  private claimDaily(id: string): void {
    const reward = this.dailyManager.claim(id);
    if (reward > 0) {
      this.renderDaily();
      this.renderMenu();
      this.showMenuToast(`每日悬赏完成 // +${reward} CR`);
    }
  }

  private openChallenge(): void {
    if (this.state !== 'MENU') return;
    this.challengeStatusEl.textContent =
      '挑战码会在本机保存，并在计时赛中作为幽灵车回放。';
    const existing = this.save.getGhostChallenge(this.selectedTrackId);
    if (existing) {
      this.challengeCodeEl.value = encodeChallenge(
        this.selectedTrackId,
        existing,
        existing.label,
      );
    } else {
      this.challengeCodeEl.value = '';
    }
    this.challengeModal.classList.remove('is-hidden');
  }

  private closeChallenge(): void {
    this.challengeModal.classList.add('is-hidden');
  }

  private async copyChallengeCode(): Promise<void> {
    const best = this.save.getBestLap(this.selectedTrackId);
    if (!best) {
      this.challengeStatusEl.textContent = '当前赛道没有最佳圈速 // NO BEST LAP';
      return;
    }
    const code = encodeChallenge(this.selectedTrackId, best, 'FRIEND-GHOST');
    this.challengeCodeEl.value = code;
    try {
      await navigator.clipboard.writeText(code);
      this.challengeStatusEl.textContent = '挑战码已复制 // COPIED';
    } catch {
      this.challengeCodeEl.focus();
      this.challengeCodeEl.select();
      this.challengeStatusEl.textContent = '已选中挑战码，请按 Ctrl/Cmd+C // SELECTED';
    }
  }

  private loadChallengeCode(): void {
    const decoded = decodeChallenge(this.challengeCodeEl.value);
    if (!decoded) {
      this.challengeStatusEl.textContent = '无效挑战码 // INVALID CODE';
      return;
    }
    if (!TRACKS.some((track) => track.id === decoded.trackId)) {
      this.challengeStatusEl.textContent = '挑战码对应的赛道不存在 // UNKNOWN TRACK';
      return;
    }
    this.save.setGhostChallenge(decoded.trackId, decoded.record);
    this.ghostEnabled = true;
    if (this.selectedMode !== 'TIME_TRIAL') this.setMode('TIME_TRIAL');
    if (this.selectedTrackId !== decoded.trackId) {
      this.selectTrack(decoded.trackId);
    } else {
      this.renderMenu();
    }
    this.closeChallenge();
    this.showMenuToast('挑战幽灵已加载 // RIVAL GHOST READY');
  }

  private startPhotoMode(): void {
    if (this.photoMode) return;
    if (this.state !== 'COUNTDOWN' && this.state !== 'RACING') return;
    this.paused = true;
    this.photoYaw = this.physics.heading + Math.PI;
    this.photoPitch = 0.28;
    this.photoDistance = 9;
    this.photoMode = true;
    this.hud.hide();
    this.photoOverlay.classList.remove('is-hidden');
  }

  private stopPhotoMode(): void {
    if (!this.photoMode) return;
    this.photoMode = false;
    this.photoOverlay.classList.add('is-hidden');
    this.cameraRig.snapTo(this.physics.position, this.physics.heading);
    this.hud.show();
    this.hud.showPause();
  }

  private capturePhoto(): void {
    this.renderer.render(this.scene, this.cameraRig.camera);
    const dataUrl = this.renderer.domElement.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `neon-velocity-${Date.now()}.png`;
    link.click();
    this.showMenuToast('截图已保存 // PHOTO SAVED');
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
    if (this.selectedMode === 'ONLINE_1V1' && !this.onlineLaunching) {
      this.openOnlineLobby();
      return;
    }
    if (
      this.selectedMode !== 'CHAMPIONSHIP' &&
      this.selectedMode !== 'ONLINE_1V1' &&
      !this.save.isTrackUnlocked(this.selectedTrackId)
    ) {
      this.showMenuToast('赛道尚未解锁 // CIRCUIT LOCKED');
      return;
    }
    this.paused = false;
    this.hud.hidePause();
    this.closeGarage();
    this.clearResultsTimer();
    this.victoryBannerEl.classList.add('is-hidden');
    this.disposeRaceStarter();
    this.victoryCelebrated = false;
    if (this.selectedMode !== 'ONLINE_1V1') {
      this.closeOnlineLobby();
      this.onlineHudEl.classList.add('is-hidden');
      this.onlineResultEl.classList.add('is-hidden');
    }
    this.celebration.reset();
    this.trackView.resetCrowdCelebration();
    if (this.selectedMode === 'CHAMPIONSHIP') this.syncChampionshipTrack();
    const appEl = document.getElementById('app');
    if (appEl) appEl.scrollTop = 0;
    this.menuScreen.classList.add('is-hidden');
    this.hud.hideResults();
    this.hud.show();

    if (this.selectedMode === 'SPLIT_SCREEN') this.ensureSplitPlayers();
    else this.disposeSplitPlayers();
    const race = this.ensureRace();
    race.setChips({
      launchBoost: this.equippedChips.has('launch'),
      shield: this.equippedChips.has('shield'),
      doubleCoins: this.equippedChips.has('double'),
    });
    this.equippedChips.clear();
    this.previewChip = null;
    race.setGhostEnabled(this.ghostEnabled);
    this.sparkSystem.clear();
    race.start();
    this.renderChips();
    this.state = 'COUNTDOWN';
    this.cameraRig.snapTo(this.physics.position, this.physics.heading);
    if (this.cameraRig2 && this.physics2) {
      this.cameraRig2.snapTo(this.physics2.position, this.physics2.heading);
    }
    if (this.selectedMode === 'SPLIT_SCREEN') {
      this.hud.showSplitHud();
    } else {
      this.hud.hideSplitHud();
    }
    this.audio.setRacing(true);

    if (
      this.selectedMode === 'AI_RACE' ||
      this.selectedMode === 'ELIMINATION' ||
      this.selectedMode === 'CHAMPIONSHIP'
    ) {
      this.raceStarter = new RaceStarter(
        this.scene,
        this.trackView,
        this.trackConfig.neonColor,
      );
      this.raceStarter.play();
    }
  }

  private ensureSplitPlayers(): void {
    if (this.physics2 && this.physics2.track === this.trackView.path) {
      return;
    }
    this.disposeSplitPlayers();
    const physics = new VehiclePhysics(
      this.trackView.path,
      this.carConfig,
      this.save.getUpgrades(this.carConfig.id),
      this.save.proTuning,
    );
    physics.setSurfaceGrip(this.weatherGrip);
    const mesh = new CarMesh(this.carConfig, this.currentCarMeshOptions(this.player2Paint));
    mesh.setTransform(physics.position, physics.heading, physics.pitch);
    const camera = new CameraRig(window.innerWidth / 2 / window.innerHeight);
    this.scene.add(mesh.group, mesh.effectsRoot);
    this.physics2 = physics;
    this.carMesh2 = mesh;
    this.cameraRig2 = camera;
  }

  private disposeSplitPlayers(): void {
    if (this.carMesh2) {
      this.scene.remove(this.carMesh2.group);
      this.scene.remove(this.carMesh2.effectsRoot);
      this.carMesh2.dispose();
    }
    this.carMesh2 = null;
    this.physics2 = null;
    this.cameraRig2 = null;
  }

  private openOnlineLobby(): void {
    if (this.state !== 'MENU') return;
    if (this.online) {
      this.online.close();
      this.online = null;
      this.disposeOnlineRemote();
    }
    this.onlineModalEl.classList.remove('is-hidden');
    this.onlineRoomEl.classList.add('is-hidden');
    this.onlineCodeInput.value = '';
    this.onlineStartBtn.disabled = true;
    this.onlineHost = false;
    this.onlineRemoteInfo = null;
    this.onlineRemoteState = null;
    this.onlineResultEl.classList.add('is-hidden');
    this.setOnlineStatus('选择创建房间或加入房间。');
  }

  private setOnlineStatus(text: string): void {
    this.onlineStatusEl.textContent = text;
  }

  private closeOnlineLobby(): void {
    this.online?.close();
    this.online = null;
    this.onlineModalEl.classList.add('is-hidden');
    this.onlineHudEl.classList.add('is-hidden');
    this.disposeOnlineRemote();
  }

  private createOnlineRoom(): void {
    if (this.state !== 'MENU') return;
    this.closeOnlineLobby();
    this.onlineHost = true;
    this.onlineRemoteInfo = null;
    this.onlineLocalFinishMs = null;
    this.onlineRemoteFinishMs = null;
    this.onlineModalEl.classList.remove('is-hidden');
    this.onlineStartBtn.disabled = true;
    this.onlineRoomEl.classList.remove('is-hidden');
    this.onlineRoomCodeEl.textContent = '----';
    this.setOnlineStatus('正在连接 PeerJS…');
    const config: DuelRaceConfig = {
      trackId: this.selectedTrackId,
      weather: this.weather,
    };
    const online = new OnlineDuel(
      'HOST',
      config,
      { carId: this.selectedCarId, paint: this.playerPaint },
      this.onlineCallbacks(),
    );
    this.online = online;
    void online.createRoom().catch(() => {
      if (this.online === online) this.setOnlineStatus('创建房间失败。');
    });
  }

  private joinOnlineRoom(): void {
    if (this.state !== 'MENU') return;
    const code = this.onlineCodeInput.value.replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) {
      this.setOnlineStatus('请输入 4 位房间码。');
      return;
    }
    this.closeOnlineLobby();
    this.onlineHost = false;
    this.onlineRemoteInfo = null;
    this.onlineLocalFinishMs = null;
    this.onlineRemoteFinishMs = null;
    this.onlineModalEl.classList.remove('is-hidden');
    this.onlineStartBtn.disabled = true;
    this.setOnlineStatus('正在连接房间…');
    const online = new OnlineDuel(
      'GUEST',
      { trackId: this.selectedTrackId, weather: this.weather },
      { carId: this.selectedCarId, paint: this.playerPaint },
      this.onlineCallbacks(),
    );
    this.online = online;
    void online.joinRoom(code).catch(() => {
      if (this.online === online) this.setOnlineStatus('加入房间失败。');
    });
  }

  private beginOnlineDuel(): void {
    if (!this.online || !this.onlineHost) return;
    this.onlineStartBtn.disabled = true;
    this.online.begin();
  }

  private onlineCallbacks() {
    return {
      onRoomCode: (code: string) => {
        this.onlineRoomCodeEl.textContent = code;
        this.setOnlineStatus('房间已创建，等待另一台设备加入…');
      },
      onPeerJoined: (info: DuelRacerInfo) => {
        this.onlineRemoteInfo = info;
        this.onlineStartBtn.disabled = false;
        this.setOnlineStatus('对手已连接，可以开始对战。');
      },
      onReady: (config: DuelRaceConfig, remoteInfo: DuelRacerInfo) => {
        this.onlineRemoteInfo = remoteInfo;
        this.applyOnlineConfig(config);
        this.setOnlineStatus('赛道与天气已同步，等待房主开始…');
      },
      onStart: (config: DuelRaceConfig) => {
        this.startOnlineRace(config);
      },
      onRemoteState: (state: DuelRemoteState) => {
        this.onlineRemoteState = state;
        this.updateOnlineHud();
      },
      onRemoteFinish: (timeMs: number) => {
        this.onlineRemoteFinishMs = timeMs;
        this.updateOnlineResult();
      },
      onStatus: (text: string) => this.setOnlineStatus(text),
      onError: (text: string) => {
        this.setOnlineStatus(text);
        this.showMenuToast(text, 1800);
      },
      onClosed: () => {
        this.onlineHudEl.classList.add('is-hidden');
        this.setOnlineStatus('对手已断开连接。');
        this.showMenuToast('联机对手已断开 // CONNECTION LOST', 1800);
        this.online?.close();
        this.online = null;
        this.disposeOnlineRemote();
      },
    };
  }

  private applyOnlineConfig(config: DuelRaceConfig): void {
    const track = getTrackById(config.trackId);
    const trackChanged = this.trackConfig?.id !== track.id;
    const weatherChanged = this.weather !== config.weather;
    this.selectedTrackId = track.id;
    this.weather = config.weather;
    this.save.setWeather(config.weather);
    if (trackChanged || weatherChanged || !this.trackView) {
      this.buildSession(track, this.carConfig, this.playerPaint);
    }
    this.renderMenu();
  }

  private startOnlineRace(config: DuelRaceConfig): void {
    if (this.onlineLocalFinishMs !== null) return;
    this.applyOnlineConfig(config);
    this.onlineModalEl.classList.add('is-hidden');
    this.onlineLocalFinishMs = null;
    this.onlineRemoteFinishMs = null;
    this.onlineRemoteState = null;
    this.ensureOnlineRemoteMesh(this.onlineRemoteInfo);
    this.onlineLaunching = true;
    try {
      this.startRace();
    } finally {
      this.onlineLaunching = false;
    }
    this.onlineHudEl.classList.remove('is-hidden');
    this.onlineResultEl.classList.add('is-hidden');
  }

  private ensureOnlineRemoteMesh(info: DuelRacerInfo | null): void {
    this.disposeOnlineRemote();
    const config = getCarById(info?.carId ?? this.selectedCarId);
    const paint = info?.paint ?? '#66ccff';
    const mesh = new CarMesh(config, {
      primaryColor: paint,
      accentColor: accentFor(paint),
      detail: 'full',
      wheelStyle: this.save.visualCustom.wheelStyle,
      headlights: this.weather === 'MIDNIGHT_NEON',
      nightMode: this.weather === 'MIDNIGHT_NEON' || this.weather === 'HEAVY_RAIN',
    });
    const frame = this.trackView.path.frameAt(0.004);
    const position = frame.position
      .clone()
      .addScaledVector(frame.flatTangent, 0.5)
      .addScaledVector(frame.right, 5);
    position.y += 0.02;
    mesh.setTransform(position, Math.atan2(frame.flatTangent.x, frame.flatTangent.z), 0);
    this.scene.add(mesh.group, mesh.effectsRoot);
    this.onlineRemoteMesh = mesh;
  }

  private disposeOnlineRemote(): void {
    if (!this.onlineRemoteMesh) return;
    this.scene.remove(this.onlineRemoteMesh.group);
    this.scene.remove(this.onlineRemoteMesh.effectsRoot);
    this.onlineRemoteMesh.dispose();
    this.onlineRemoteMesh = null;
  }

  private updateOnlineNetwork(): void {
    if (!this.online || this.selectedMode !== 'ONLINE_1V1' || !this.race) return;
    const physics = this.physics;
    this.online.sendState({
      x: physics.position.x,
      y: physics.position.y,
      z: physics.position.z,
      heading: physics.heading,
      speed: physics.speed,
      steer: physics.steer,
      drifting: physics.isDrifting,
      nitroActive: physics.isNitroActive,
      boosting: physics.isBoosting,
      lap: this.race.playerLap,
      progress: physics.splineProgress,
      receivedAt: 0,
    });
  }

  private updateRemoteOnlineCar(dt: number): void {
    const mesh = this.onlineRemoteMesh;
    const state = this.onlineRemoteState;
    if (!mesh || !state) return;
    mesh.group.visible = true;
    mesh.effectsRoot.visible = true;
    mesh.setTransform(
      new THREE.Vector3(state.x, state.y, state.z),
      state.heading,
      0,
    );
    mesh.update(dt, {
      speed: state.speed,
      steer: state.steer,
      drifting: state.drifting,
      nitroActive: state.nitroActive,
      boosting: state.boosting,
      throttle: 0.4,
      travelHeading: state.heading,
    });
  }

  private updateOnlineHud(): void {
    if (!this.onlineRemoteState || !this.race) return;
    const state = this.onlineRemoteState;
    this.onlineRivalLapEl.textContent = `LAP ${state.lap}`;
    const local = this.race.playerLap - 1 + this.physics.splineProgress;
    const remote = state.lap - 1 + state.progress;
    const gap = remote - local;
    this.onlineRivalGapEl.textContent = `${gap >= 0 ? '+' : ''}${(gap * 100).toFixed(0)}%`;
  }

  private updateOnlineResult(): void {
    if (this.onlineLocalFinishMs === null) {
      this.onlineResultEl.classList.add('is-hidden');
      return;
    }
    const local = this.onlineLocalFinishMs;
    const remote = this.onlineRemoteFinishMs;
    this.onlineResultEl.classList.remove('is-hidden');
    if (remote === null) {
      this.onlineResultEl.textContent = `本机完成 ${formatTimeMs(local)} // 等待对手冲线…`;
      return;
    }
    const won = local <= remote;
    this.onlineResultEl.textContent = won
      ? `1V1 VICTORY // 本机胜出 · ${formatTimeMs(local)} vs ${formatTimeMs(remote)}`
      : `1V1 DEFEAT // 对手胜出 · ${formatTimeMs(local)} vs ${formatTimeMs(remote)}`;
  }

  private disposeRaceStarter(): void {
    this.raceStarter?.dispose();
    this.raceStarter = null;
    this.cameraRig.setLaunchCeremony(0);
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
      secondPlayerPhysics: this.selectedMode === 'SPLIT_SCREEN' ? this.physics2 ?? undefined : undefined,
      secondPlayerMesh: this.selectedMode === 'SPLIT_SCREEN' ? this.carMesh2 ?? undefined : undefined,
      secondPlayerConfig: this.selectedMode === 'SPLIT_SCREEN' ? this.carConfig : undefined,
      secondPlayerPaint: this.player2Paint,
      hud: this.hud,
      audio: this.audio,
      save: this.save,
      ghostEnabled: this.ghostEnabled,
      surfaceGrip: this.weatherGrip,
      headlights: this.weather === 'MIDNIGHT_NEON',
      nightMode: this.weather === 'MIDNIGHT_NEON' || this.weather === 'HEAVY_RAIN',
      challengeGhost:
        this.selectedMode === 'TIME_TRIAL'
          ? this.save.getGhostChallenge(this.selectedTrackId)
          : null,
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
      onElimination: (event) => {
        for (let i = 0; i < 4; i++) {
          this.sparkSystem.emit(
            event.position.clone().add(new THREE.Vector3(0, 0.7 + i * 0.2, 0)),
            new THREE.Vector3(Math.cos(i * 1.7), 0.4, Math.sin(i * 1.7)),
            1,
          );
        }
        this.cameraRig.addShake(0.8);
        this.flashScreen();
        this.audio.playCollision(1);
      },
    });
    return this.race;
  }

  private handleFinish(result: RaceResult): void {
    this.state = 'FINISHED';
    this.paused = false;
    this.hud.hidePause();
    this.hud.hideSplitHud();
    this.disposeRaceStarter();
    this.audio.setRacing(false);
    this.audio.setCrowd(0, 0);

    if (result.mode === 'ONLINE_1V1') {
      this.onlineLocalFinishMs = result.totalTimeMs;
      this.online?.sendFinish(result.totalTimeMs);
      this.onlineHudEl.classList.add('is-hidden');
      this.updateOnlineResult();
    }
    if (result.mode === 'SPLIT_SCREEN') {
      const standings = this.race?.getStandings() ?? [];
      const p1 = standings.find((entry) => entry.isPlayer);
      const p2 = standings.find((entry) => entry.id === 'player-2');
      this.onlineResultEl.classList.remove('is-hidden');
      this.onlineResultEl.textContent =
        `同屏双人结算 // 1P P${p1?.position ?? 1} · 2P P${p2?.position ?? 2}`;
    }
    const victory = this.isVictoryResult(result);
    if (victory && !this.victoryCelebrated) {
      this.victoryCelebrated = true;
      this.trackView.triggerCrowdCelebration();
      this.celebration.trigger(
        this.trackView.getCelebrationPoints(),
        this.physics.position.clone(),
      );
      this.victoryBannerEl.classList.remove('is-hidden');
      this.audio.playVictoryCelebration();
    } else if (!victory) {
      this.celebration.reset();
      this.victoryBannerEl.classList.add('is-hidden');
    }

    if (result.position === 1 && !result.eliminated && !result.caught) {
      this.unlockNextTracks(result.trackId);
    }

    const stats = this.race?.getDailyStats();
    if (stats) {
      const won =
        result.position === 1 &&
        !result.eliminated &&
        !result.caught &&
        (result.mode === 'AI_RACE' ||
          result.mode === 'ELIMINATION' ||
          result.mode === 'CHAMPIONSHIP' ||
          result.mode === 'HOT_PURSUIT');
      this.dailyManager.recordRace({
        driftSeconds: stats.driftSeconds,
        nearMisses: stats.nearMisses,
        nitroUsed: stats.nitroUsed,
        won,
      });
    }

    if (result.mode === 'CHAMPIONSHIP') {
      this.updateChampionshipAfterRace(result);
    }

    this.clearResultsTimer();
    this.finishCinematic = true;
    this.finishCinematicStart = this.elapsed;
    // On a win the gold banner owns the screen; the slow-motion caption is
    // reserved for non-victory finishes.
    this.finishCinematicEl.classList.toggle('is-hidden', victory);
    this.hud.hide();
    this.resultsTimer = window.setTimeout(() => {
      this.resultsTimer = null;
      this.finishCinematic = false;
      this.finishCinematicEl.classList.add('is-hidden');
      this.victoryBannerEl.classList.add('is-hidden');
      this.hud.showResults(result, result.isNewBestLap);
      this.refreshDailyBadge();
    }, victory ? 3500 : 1900);
  }

  private isVictoryResult(result: RaceResult): boolean {
    if (result.mode === 'ONLINE_1V1') return false;
    if (result.eliminated || result.caught) return false;
    if (result.mode === 'DRIFT_ATTACK') return result.driftMedal === 'GOLD';
    if (result.mode === 'TIME_TRIAL') return result.isNewBestLap;
    return result.position === 1;
  }

  private unlockNextTracks(trackId: string): void {
    const unlocked: string[] = [];
    for (const track of TRACKS) {
      if (
        track.unlockAfter === trackId &&
        !this.save.isTrackUnlocked(track.id) &&
        this.save.unlockTrack(track.id)
      ) {
        unlocked.push(track.nameZh ?? track.name);
      }
    }
    if (unlocked.length > 0) {
      this.showMenuToast(`新赛道解锁 // ${unlocked.join(' · ')}`, 2200);
    }
  }

  private refreshDailyBadge(): void {
    const count = this.dailyManager.claimableCount;
    this.dailyBadgeEl.textContent = String(count);
    this.dailyBadgeEl.classList.toggle('is-hidden', count === 0);
  }

  private clearResultsTimer(): void {
    if (this.resultsTimer !== null) {
      window.clearTimeout(this.resultsTimer);
      this.resultsTimer = null;
    }
    this.finishCinematic = false;
    this.finishCinematicEl.classList.add('is-hidden');
  }

  private showMenu(): void {
    this.state = 'MENU';
    this.paused = false;
    this.hud.hidePause();
    this.audio.setRacing(false);
    this.audio.setCrowd(0, 0);
    this.disposeRaceStarter();
    this.victoryCelebrated = false;
    this.closeOnlineLobby();
    this.onlineHudEl.classList.add('is-hidden');
    this.onlineResultEl.classList.add('is-hidden');
    this.celebration.reset();
    this.trackView.resetCrowdCelebration();
    this.clearResultsTimer();
    this.victoryBannerEl.classList.add('is-hidden');
    this.closeGarage();
    this.hud.hide();
    this.hud.hideResults();
    this.race?.dispose();
    this.race = null;
    this.disposeSplitPlayers();
    if (this.selectedMode === 'CHAMPIONSHIP') this.syncChampionshipTrack();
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
      const split = this.selectedMode === 'SPLIT_SCREEN';
      const drive = this.input.getDriveInputFor(1, split);
      const drive2 = split ? this.input.getDriveInputFor(2, true) : undefined;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 10) {
        this.race.update(FIXED_DT, drive, drive2);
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
    if (!this.paused && this.raceStarter) {
      this.raceStarter.update(dt, this.race?.phase ?? 'IDLE');
      if (this.raceStarter.done) {
        this.raceStarter.dispose();
        this.raceStarter = null;
      }
    }
    if (this.raceStarter) {
      this.cameraRig.setLaunchCeremony(
        this.raceStarter.cameraWeight,
        this.raceStarter.cameraFocusPoint,
      );
    } else {
      this.cameraRig.setLaunchCeremony(0);
    }
    this.trackView.update(this.elapsed, this.physics.position);
    this.weatherSystem.update(dt, this.physics.position);
    this.updateLightning(dt);
    this.race?.updateVisuals(dt);
    this.updateRemoteOnlineCar(dt);
    this.updateOnlineNetwork();
    this.sparkSystem.update(dt);
    this.celebration.update(dt);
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
    this.renderFrame();
    requestAnimationFrame(this.frame);
  };

  private renderFrame(): void {
    const split =
      this.selectedMode === 'SPLIT_SCREEN' &&
      this.cameraRig2 !== null &&
      this.physics2 !== null;
    if (!split) {
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
      this.renderer.render(this.scene, this.cameraRig.camera);
      return;
    }
    const width = window.innerWidth;
    const height = window.innerHeight;
    const half = Math.floor(width / 2);
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(0, 0, half, height);
    this.renderer.setScissor(0, 0, half, height);
    this.renderer.render(this.scene, this.cameraRig.camera);
    this.renderer.setViewport(half, 0, width - half, height);
    this.renderer.setScissor(half, 0, width - half, height);
    this.renderer.render(this.scene, this.cameraRig2!.camera);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, width, height);
  }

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
    if (this.photoMode) {
      const target = this.physics.position.clone();
      target.y += 0.65;
      const horizontal = Math.cos(this.photoPitch) * this.photoDistance;
      this.cameraRig.camera.position.set(
        target.x + Math.sin(this.photoYaw) * horizontal,
        target.y + Math.sin(this.photoPitch) * this.photoDistance,
        target.z + Math.cos(this.photoYaw) * horizontal,
      );
      this.cameraRig.camera.lookAt(target);
      return;
    }
    if (
      this.selectedMode === 'SPLIT_SCREEN' &&
      this.physics2 &&
      this.cameraRig2
    ) {
      const aspect = window.innerWidth / 2 / window.innerHeight;
      this.cameraRig.setAspect(aspect);
      this.cameraRig2.setAspect(aspect);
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
      this.cameraRig2.update(
        dt,
        this.physics2.position,
        this.physics2.heading,
        this.physics2.speed,
        this.physics2.stats.maxSpeed,
        {
          drifting: this.physics2.isDrifting,
          nitroActive: this.physics2.isNitroActive,
          boosting: this.physics2.isBoosting,
          steer: this.physics2.steer,
        },
      );
      return;
    }

    if (this.finishCinematic) {
      const carPos = this.physics.position;
      const t = (this.elapsed - this.finishCinematicStart) * 0.55;
      const radius = 7.2;
      this.cameraRig.camera.position.set(
        carPos.x + Math.cos(t) * radius,
        carPos.y + 2.0 + Math.sin(t * 0.7) * 0.3,
        carPos.z + Math.sin(t) * radius,
      );
      this.cameraRig.camera.lookAt(carPos.x, carPos.y + 2.15, carPos.z);
      return;
    }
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
    this.audio.setSiren(
      this.selectedMode === 'HOT_PURSUIT' &&
        !this.paused &&
        (this.state === 'COUNTDOWN' || this.state === 'RACING'),
      this.race?.getNearestPoliceDistance() ?? Infinity,
    );
    const crowdActive =
      !this.paused && (this.state === 'COUNTDOWN' || this.state === 'RACING');
    this.audio.setCrowd(
      crowdActive ? this.trackView.crowdIntensity : 0,
      crowdActive ? this.trackView.crowdProximityLevel : 0,
    );
  }

  private updateHud(): void {
    const physics = this.physics;
    const race = this.race;
    if (this.selectedMode === 'SPLIT_SCREEN' && this.physics2) {
      const standings = race?.getStandings() ?? [];
      const p1 = standings.find((entry) => entry.isPlayer);
      const p2 = standings.find((entry) => entry.id === 'player-2');
      this.hud.updateSplitHud(
        {
          speedKmh: physics.speedKmh,
          nitro: physics.nitro,
          lap: p1?.lap ?? 1,
          position: p1?.position ?? 1,
        },
        {
          speedKmh: this.physics2.speedKmh,
          nitro: this.physics2.nitro,
          lap: p2?.lap ?? 1,
          position: p2?.position ?? 2,
        },
      );
      return;
    }
    const awareness = race?.getPlayerAwareness() ?? {
      slipstream: false,
      blindLeft: false,
      blindRight: false,
    };
    const elimination =
      race?.mode === 'ELIMINATION' ? race.getEliminationState() : null;
    const drift = race?.mode === 'DRIFT_ATTACK' ? race.getDriftAttackState() : null;
    const pursuit = race?.mode === 'HOT_PURSUIT' ? race.getPursuitState() : null;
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
      eliminationSeconds: elimination?.seconds,
      eliminationWarning: elimination?.warning,
      eliminationAlive: elimination?.alive,
      driftScore: drift?.score,
      driftCombo: drift?.combo,
      driftProgress: drift?.progress,
      driftActive: drift?.active,
      pursuitHealth: pursuit?.health,
      pursuitCheckpoints: pursuit?.checkpoints,
      pursuitCaught: pursuit?.caught,
      pursuitPolice: pursuit?.police,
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
