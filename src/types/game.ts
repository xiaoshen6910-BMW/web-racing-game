export type GameState = 'MENU' | 'COUNTDOWN' | 'RACING' | 'FINISHED';
export type GameMode =
  | 'TIME_TRIAL'
  | 'AI_RACE'
  | 'ELIMINATION'
  | 'DRIFT_ATTACK'
  | 'HOT_PURSUIT'
  | 'CHAMPIONSHIP'
  | 'SPLIT_SCREEN'
  | 'ONLINE_1V1';
export type WeatherType =
  | 'DAYLIGHT_CLEAR'
  | 'SUNSET_CLEAR'
  | 'MIDNIGHT_NEON'
  | 'HEAVY_RAIN';
export type WheelStyle = 'SPOKE_5' | 'MULTI_SPOKE' | 'AERO_DISC';
export type CosmeticId = 'neon-trail' | 'widebody-kit';
export type FlameColor = 'CYAN_BLUE' | 'NEON_PURPLE' | 'SOLAR_GOLD' | 'TOXIC_GREEN';
export type CarArchetype = 'BALANCED' | 'SPEED' | 'DRIFT';
export type CarGroup = 'STREET' | 'OFFROAD' | 'HYPER' | 'FORMULA';
export type CarModelId =
  | 'supra-98'
  | 'nsx-r92'
  | 'm3-gtr'
  | 'r8-v10'
  | 'amg-gt'
  | 'f40-scuderia'
  | 'svj-bull'
  | 'gtr-r34'
  | 'rx7-fd'
  | 'huayra-bc'
  | 'jesko-abs'
  | 'chiron-ss'
  | 'rs6-avant'
  | 'wrx-rally'
  | 'baja-truck'
  | 'g63-offroad'
  | 'dakar-buggy'
  | 'f1-veloce'
  | 'f1-legend'
  | 'apex-lmp'
  | 'valkyrie-amr';

export interface CarConfig {
  id: string;
  name: string;
  model: CarModelId;
  archetype: CarArchetype;
  group: CarGroup;
  /** Chinese background / mechanical profile. */
  description: string;
  /** Short standout physics trait shown as a badge. */
  advantageTag: string;
  /** Recommended circuit types or specific venues. */
  recommendedTracks: readonly string[];
  baseMaxSpeed: number; // 基础极速（单位：m/s）
  baseAcceleration: number; // 基础加速度（单位：m/s²）
  baseHandling: number; // 转向灵敏度
  driftFactor: number; // 漂移蓄力与侧滑倍率
  primaryColor: string;
  accentColor: string;
  unlockCost: number;
  /** Hidden prototype, revealed only when awarded by the championship. */
  hidden?: boolean;
}

export interface ProTuningConfig {
  gripVsDrift: number; // -1.0 (drift) .. +1.0 (grip), default 0
  accelVsTopSpeed: number; // -1.0 (acceleration) .. +1.0 (top speed), default 0
}

export interface VisualCustomConfig {
  bodyColor: string;
  underglowColor: string; // 'NONE' disables the underglow
  wheelStyle: WheelStyle;
  flameColor: FlameColor;
}

export interface DailyBounty {
  id: string;
  dateKey: string;
  descriptionZh: string;
  descriptionEn: string;
  type: 'DRIFT_TIME' | 'WIN_RACE' | 'NEAR_MISS' | 'NO_NITRO_WIN';
  targetValue: number;
  currentValue: number;
  rewardCoins: number;
  claimed: boolean;
}

export interface ChampionshipState {
  tier: 'ROOKIE' | 'MASTER' | 'LEGEND';
  currentRound: number; // 0..2
  standings: { [racerId: string]: number };
}

export type TrackScenery = 'city' | 'forest' | 'harbor' | 'mountain';
export type TrackBiome =
  | 'CITY'
  | 'FOREST'
  | 'MOUNTAIN'
  | 'COAST'
  | 'PERMANENT'
  | 'ICE'
  | 'SNOW'
  | 'SAVANNA'
  | 'DESERT';
export type TrackCategory = 'URBAN' | 'COASTAL' | 'MOUNTAIN' | 'PRO';
export type TrackContinent =
  | 'EUROPE'
  | 'ASIA'
  | 'NORTH_AMERICA'
  | 'SOUTH_AMERICA'
  | 'OCEANIA'
  | 'AFRICA'
  | 'ANTARCTICA';

export interface TrackConfig {
  id: string;
  name: string;
  nameZh?: string;
  difficulty: 1 | 2 | 3;
  roadWidth: number; // 赛道总宽度
  laps: number; // 默认圈数
  skyColor: string;
  fogColor: string;
  roadColor: string;
  neonColor: string;
  controlPoints: [number, number, number][]; // 闭合样条控制点 [x, y, z]
  /** Index of the control point used as the start/finish line. */
  startControlIndex?: number;
  boostPadProgress: number[]; // 加速带所在赛道进度位置 [0.0 ~ 1.0]
  /** Environmental dressing. Defaults to a neon city. */
  scenery?: TrackScenery;
  /** Region-specific visual theme layered over the base scenery. */
  biome?: TrackBiome;
  /** Visual tunnel ranges expressed as [startProgress, endProgress]. */
  tunnelRanges?: [number, number][];
  /** Optional banked corners. Angle is radians; positive raises the right edge. */
  bankedCorners?: { progress: number; span: number; angle: number }[];
  /** Four-tab circuit category. */
  category: TrackCategory;
  /** Credit price when the track is not yet unlocked. */
  unlockCost?: number;
  /** Unlock by winning this track (or buying it directly). */
  unlockAfter?: string;
  /** Nürburgring is the post-12 ultimate challenge. */
  ultimate?: boolean;
  /** Snow/ice dressing for alpine circuits. */
  snow?: boolean;
  /** Drainage gutter visual on mountain hairpins. */
  gutter?: boolean;
  /** Dense rectilinear tower blocks for Shinjuku. */
  denseCity?: boolean;
  /** Extra bridge/viaduct dressing for bay or causeway circuits. */
  overpass?: boolean;
  /** Extra long bridge piers and cables. */
  causeway?: boolean;
  /** World tour metadata. */
  continent?: TrackContinent;
  country?: string;
  location?: { lat: number; lng: number };
  history?: string;
  tags?: readonly string[];
}

export interface RacerState {
  id: string;
  name: string;
  isPlayer: boolean;
  position: { x: number; y: number; z: number };
  heading: number;
  speed: number;
  nitro: number; // 0 ~ 100
  isDrifting: boolean;
  isBoosting: boolean;
  driftCharge: number;
  lap: number; // 当前圈数（1 ~ totalLaps）
  splineProgress: number; // 当前圈内进度 [0.0 ~ 1.0]
  totalProgress: number; // 累计总进度（lap + splineProgress，用于实时排名）
  lapTimes: number[]; // 每圈耗时（毫秒）
  finished: boolean;
  finishTime: number;
}

export interface GhostFrame {
  time: number; // 相对起跑时间戳（ms）
  x: number;
  y: number;
  z: number;
  heading: number;
}

export interface PlayerUpgrades {
  engineLevel: number; // 1 ~ 10 (6-10 cyber overclock)
  tiresLevel: number; // 1 ~ 10
  nitroLevel: number; // 1 ~ 10
}

export type UpgradeKeyLike = keyof PlayerUpgrades;

export interface BestLapRecord {
  timeMs: number;
  ghostFrames: GhostFrame[];
}

export interface PlayerSaveData {
  coins: number;
  unlockedCars: string[];
  selectedCarId: string;
  selectedColor: string;
  upgrades: {
    [carId: string]: PlayerUpgrades;
  };
  bestLapRecords: {
    [trackId: string]: BestLapRecord;
  };
  weather: WeatherType;
  visualCustom: VisualCustomConfig;
  proTuning: ProTuningConfig;
  cosmetics: {
    owned: CosmeticId[];
    neonTrail: boolean;
    widebodyKit: boolean;
  };
  dailyBounties: DailyBounty[];
  championship: ChampionshipState;
  /** Friend ghosts loaded from challenge codes, keyed by track id. */
  ghostChallenges: {
    [trackId: string]: BestLapRecord & { label?: string };
  };
  unlockedTracks: string[];
}

/** Resolved car performance after applying garage upgrades. */
export interface EffectiveCarStats {
  maxSpeed: number;
  acceleration: number;
  handling: number;
  driftFactor: number;
  nitroEfficiency: number;
  /** Group-specific physics traits. */
  driftChargeMultiplier: number;
  miniBoostMultiplier: number;
  nitroBoostMultiplier: number;
  downforceMultiplier: number;
  collisionMass: number;
}

/** Per-frame driving intent shared by player input and AI drivers. */
export interface DriveInput {
  throttle: number; // -1 brake/reverse .. 1 full throttle
  steer: number; // -1 left .. 1 right
  drift: boolean;
  nitro: boolean;
}

export type DriftMedal = 'GOLD' | 'SILVER' | 'BRONZE' | 'NONE';

export interface RaceResult {
  mode: GameMode;
  trackId: string;
  trackName: string;
  carId: string;
  carName: string;
  position: number;
  totalRacers: number;
  totalTimeMs: number;
  bestLapMs: number;
  lapTimes: number[];
  laps: number;
  topSpeedKmh: number;
  coinsEarned: number;
  isNewBestLap: boolean;
  driftScore?: number;
  driftMedal?: DriftMedal;
  eliminated?: boolean;
  caught?: boolean;
  championshipPoints?: number;
  championshipRound?: number;
  championshipComplete?: boolean;
  championshipWon?: boolean;
  championshipTier?: ChampionshipState['tier'];
  championshipUnlocked?: boolean;
}

export interface RaceStanding {
  id: string;
  name: string;
  isPlayer: boolean;
  lap: number;
  totalProgress: number;
  position: number;
  finished: boolean;
  finishTime: number;
  eliminated?: boolean;
}
