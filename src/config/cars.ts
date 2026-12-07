import type {
  CarConfig,
  EffectiveCarStats,
  PlayerUpgrades,
  ProTuningConfig,
  UpgradeKeyLike,
} from '../types/game';

/**
 * Twelve selectable arcade machines plus the hidden prototype. Every name, badge and body is an original
 * code — no manufacturer logos or trademarked model names are used. The
 * proportions and aero signatures are inspired by classic performance eras
 * while remaining fully procedural.
 *
 * Stats are m/s, m/s² and handling multipliers. The first two machines are
 * always available; the rest are bought with race credits.
 */
export const CARS: readonly CarConfig[] = [
  {
    id: 'supra-98',
    name: 'SUPRA-98',
    model: 'supra-98',
    archetype: 'SPEED',
    baseMaxSpeed: 67,
    baseAcceleration: 27,
    baseHandling: 2.35,
    driftFactor: 1.12,
    primaryColor: '#ff8a00',
    accentColor: '#ffe08a',
    unlockCost: 0,
  },
  {
    id: 'nsx-r92',
    name: 'NSX-R92',
    model: 'nsx-r92',
    archetype: 'DRIFT',
    baseMaxSpeed: 63,
    baseAcceleration: 27.5,
    baseHandling: 2.85,
    driftFactor: 1.28,
    primaryColor: '#f2f5ff',
    accentColor: '#ff2a2a',
    unlockCost: 0,
  },
  {
    id: 'm3-gtr',
    name: 'M3-GTR',
    model: 'm3-gtr',
    archetype: 'BALANCED',
    baseMaxSpeed: 65,
    baseAcceleration: 26.5,
    baseHandling: 2.6,
    driftFactor: 1.16,
    primaryColor: '#c8d2df',
    accentColor: '#3f7fff',
    unlockCost: 550,
  },
  {
    id: 'r8-v10',
    name: 'R8-V10',
    model: 'r8-v10',
    archetype: 'BALANCED',
    baseMaxSpeed: 68,
    baseAcceleration: 26,
    baseHandling: 2.7,
    driftFactor: 1.14,
    primaryColor: '#aab3bf',
    accentColor: '#ffbe0b',
    unlockCost: 850,
  },
  {
    id: 'amg-gt',
    name: 'AMG-GT',
    model: 'amg-gt',
    archetype: 'SPEED',
    baseMaxSpeed: 70,
    baseAcceleration: 26.5,
    baseHandling: 2.5,
    driftFactor: 1.18,
    primaryColor: '#4c545e',
    accentColor: '#ff3355',
    unlockCost: 1200,
  },
  {
    id: 'f40-scuderia',
    name: 'F40-SCUDERIA',
    model: 'f40-scuderia',
    archetype: 'SPEED',
    baseMaxSpeed: 72,
    baseAcceleration: 28.5,
    baseHandling: 2.45,
    driftFactor: 1.1,
    primaryColor: '#ff1e2d',
    accentColor: '#ffe15a',
    unlockCost: 1600,
  },
  {
    id: 'svj-bull',
    name: 'SVJ-BULL',
    model: 'svj-bull',
    archetype: 'SPEED',
    baseMaxSpeed: 74,
    baseAcceleration: 29,
    baseHandling: 2.55,
    driftFactor: 1.2,
    primaryColor: '#63c91f',
    accentColor: '#b6ff4d',
    unlockCost: 2200,
  },
  {
    id: 'gtr-r34',
    name: 'GTR-R34',
    model: 'gtr-r34',
    archetype: 'BALANCED',
    baseMaxSpeed: 70,
    baseAcceleration: 30,
    baseHandling: 2.72,
    driftFactor: 1.16,
    primaryColor: '#7f93ad',
    accentColor: '#ff334d',
    unlockCost: 2600,
  },
  {
    id: 'rx7-fd',
    name: 'RX7-FD',
    model: 'rx7-fd',
    archetype: 'DRIFT',
    baseMaxSpeed: 66,
    baseAcceleration: 28.5,
    baseHandling: 3.02,
    driftFactor: 1.38,
    primaryColor: '#ff3d3d',
    accentColor: '#161820',
    unlockCost: 3100,
  },
  {
    id: 'huayra-bc',
    name: 'HUAYRA-BC',
    model: 'huayra-bc',
    archetype: 'SPEED',
    baseMaxSpeed: 77,
    baseAcceleration: 31,
    baseHandling: 2.82,
    driftFactor: 1.14,
    primaryColor: '#c7cbd2',
    accentColor: '#d8b56a',
    unlockCost: 3900,
  },
  {
    id: 'jesko-abs',
    name: 'JESKO-ABS',
    model: 'jesko-abs',
    archetype: 'SPEED',
    baseMaxSpeed: 81,
    baseAcceleration: 33,
    baseHandling: 2.7,
    driftFactor: 1.11,
    primaryColor: '#f4f6fb',
    accentColor: '#2196ff',
    unlockCost: 5100,
  },
  {
    id: 'chiron-ss',
    name: 'CHIRON-SS',
    model: 'chiron-ss',
    archetype: 'SPEED',
    baseMaxSpeed: 84,
    baseAcceleration: 34,
    baseHandling: 2.62,
    driftFactor: 1.08,
    primaryColor: '#113a72',
    accentColor: '#d7b56d',
    unlockCost: 6500,
  },
  {
    id: 'apex-proto',
    name: 'APEX-PROTO',
    model: 'svj-bull',
    archetype: 'SPEED',
    baseMaxSpeed: 78,
    baseAcceleration: 31,
    baseHandling: 2.75,
    driftFactor: 1.25,
    primaryColor: '#e9ffff',
    accentColor: '#00f0ff',
    unlockCost: 0,
    hidden: true,
  },
] as const;

/** Both of these are playable without spending credits. */
export const DEFAULT_UNLOCKED_CAR_IDS: readonly string[] = ['supra-98', 'nsx-r92'];

/** Selectable body paint presets for the garage customizer. */
export const PAINT_PRESETS: readonly string[] = [
  '#00f0ff',
  '#ff2a85',
  '#ffbe0b',
  '#39ff88',
  '#ff5d2e',
  '#7c4dff',
  '#f2f5ff',
  '#ff3355',
];

export const COSMETIC_ITEMS: readonly {
  id: import('../types/game').CosmeticId;
  nameZh: string;
  nameEn: string;
  cost: number;
  description: string;
}[] = [
  {
    id: 'neon-trail',
    nameZh: '车尾霓虹光带',
    nameEn: 'NEON TRAIL',
    cost: 1200,
    description: '高速时由车尾两侧拉出青/粉色霓虹光带。',
  },
  {
    id: 'widebody-kit',
    nameZh: '赛博宽体包围',
    nameEn: 'WIDEBODY KIT',
    cost: 1800,
    description: '加宽轮拱、侧裙与前唇，提升视觉压迫感。',
  },
];

export const ARCHETYPE_LABEL: Record<CarConfig['archetype'], string> = {
  BALANCED: '全能型 // ALL-ROUNDER',
  SPEED: '极速型 // TOP-SPEED',
  DRIFT: '漂移型 // DRIFT KING',
};

export const MAX_UPGRADE_LEVEL = 10;
export const CYBER_UPGRADE_START = 6;
export const UPGRADE_PRICES = {
  engineLevel: 140,
  tiresLevel: 120,
  nitroLevel: 160,
} as const;
/** Cyber-overclock prices for reaching levels 6..10. */
export const CYBER_UPGRADE_PRICES: Record<UpgradeKeyLike, readonly number[]> = {
  engineLevel: [1500, 2200, 3000, 4000, 5000],
  tiresLevel: [1400, 2000, 2800, 3800, 4800],
  nitroLevel: [1600, 2300, 3100, 4100, 5000],
};

export function getUpgradePrice(key: UpgradeKeyLike, currentLevel: number): number {
  if (currentLevel >= CYBER_UPGRADE_START - 1) {
    return CYBER_UPGRADE_PRICES[key][Math.min(4, currentLevel - 5)] ?? 5000;
  }
  return UPGRADE_PRICES[key];
}

export function getCarById(id: string): CarConfig {
  return CARS.find((car) => car.id === id) ?? CARS[0]!;
}

export function isKnownCarId(id: string): boolean {
  return CARS.some((car) => car.id === id);
}

export function getDefaultUpgrades(): PlayerUpgrades {
  return { engineLevel: 1, tiresLevel: 1, nitroLevel: 1 };
}

/**
 * Upgrade math:
 *  - levels 2-5: engine +3%, tires +4%, nitro +5% per level
 *  - levels 6-10 (cyber overclock): engine +4.5%, tires +5%, nitro +6%
 */
export function resolveCarStats(
  car: CarConfig,
  upgrades: PlayerUpgrades,
  tuning: ProTuningConfig = { gripVsDrift: 0, accelVsTopSpeed: 0 },
): EffectiveCarStats {
  const engineLevel = Math.min(MAX_UPGRADE_LEVEL, Math.max(1, upgrades.engineLevel));
  const tiresLevel = Math.min(MAX_UPGRADE_LEVEL, Math.max(1, upgrades.tiresLevel));
  const nitroLevel = Math.min(MAX_UPGRADE_LEVEL, Math.max(1, upgrades.nitroLevel));
  const engineCyber = Math.max(0, engineLevel - 5);
  const tiresCyber = Math.max(0, tiresLevel - 5);
  const nitroCyber = Math.max(0, nitroLevel - 5);
  const engine = 1 + 0.03 * (Math.min(5, engineLevel) - 1) + 0.045 * engineCyber;
  const tires = 1 + 0.04 * (Math.min(5, tiresLevel) - 1) + 0.05 * tiresCyber;
  const nitro = 1 + 0.05 * (Math.min(5, nitroLevel) - 1) + 0.06 * nitroCyber;
  // Pro tuning is a trade-off, not a free upgrade:
  // gear bias -> top speed at the cost of acceleration; grip bias -> sharper
  // steering and less drift, drift bias -> the inverse.
  const gear = Math.max(-1, Math.min(1, tuning.accelVsTopSpeed));
  const grip = Math.max(-1, Math.min(1, tuning.gripVsDrift));
  return {
    maxSpeed: car.baseMaxSpeed * engine * (1 + gear * 0.06),
    acceleration: car.baseAcceleration * engine * (1 - gear * 0.08),
    handling: car.baseHandling * tires * (1 + grip * 0.05),
    driftFactor: car.driftFactor * tires * (1 - grip * 0.1),
    nitroEfficiency: nitro,
  };
}

/** Starting grid paint jobs for the five AI rivals. */
export const BOT_PAINT_JOBS: readonly { primary: string; accent: string }[] = [
  { primary: '#ff4d4d', accent: '#ffd0d0' },
  { primary: '#7c4dff', accent: '#c6b4ff' },
  { primary: '#39ff88', accent: '#c2ffdd' },
  { primary: '#ff8a00', accent: '#ffe0b0' },
  { primary: '#31a8ff', accent: '#bfe6ff' },
];

export const BOT_NAMES: readonly string[] = [
  'VIPER',
  'GHOST-9',
  'AKIRA',
  'NOVA',
  'RAPTOR',
];
