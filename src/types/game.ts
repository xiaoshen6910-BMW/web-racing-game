export type GameState = 'MENU' | 'COUNTDOWN' | 'RACING' | 'FINISHED';
export type GameMode = 'TIME_TRIAL' | 'AI_RACE';
export type CarArchetype = 'BALANCED' | 'SPEED' | 'DRIFT';
export type CarModelId =
  | 'supra-98'
  | 'nsx-r92'
  | 'm3-gtr'
  | 'r8-v10'
  | 'amg-gt'
  | 'f40-scuderia'
  | 'svj-bull';

export interface CarConfig {
  id: string;
  name: string;
  model: CarModelId;
  archetype: CarArchetype;
  baseMaxSpeed: number; // 基础极速（单位：m/s）
  baseAcceleration: number; // 基础加速度（单位：m/s²）
  baseHandling: number; // 转向灵敏度
  driftFactor: number; // 漂移蓄力与侧滑倍率
  primaryColor: string;
  accentColor: string;
  unlockCost: number;
}

export type TrackScenery = 'city' | 'forest' | 'harbor' | 'mountain';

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
  /** Visual tunnel ranges expressed as [startProgress, endProgress]. */
  tunnelRanges?: [number, number][];
  /** Optional banked corners. Angle is radians; positive raises the right edge. */
  bankedCorners?: { progress: number; span: number; angle: number }[];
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
  engineLevel: number; // 1 ~ 5
  tiresLevel: number; // 1 ~ 5
  nitroLevel: number; // 1 ~ 5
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
}

/** Resolved car performance after applying garage upgrades. */
export interface EffectiveCarStats {
  maxSpeed: number;
  acceleration: number;
  handling: number;
  driftFactor: number;
  nitroEfficiency: number;
}

/** Per-frame driving intent shared by player input and AI drivers. */
export interface DriveInput {
  throttle: number; // -1 brake/reverse .. 1 full throttle
  steer: number; // -1 left .. 1 right
  drift: boolean;
  nitro: boolean;
}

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
}
