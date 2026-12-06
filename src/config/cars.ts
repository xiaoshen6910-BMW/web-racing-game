import type { CarConfig, EffectiveCarStats, PlayerUpgrades } from '../types/game';

/**
 * Seven original arcade machines. Every name, badge and body is an original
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

export const ARCHETYPE_LABEL: Record<CarConfig['archetype'], string> = {
  BALANCED: '全能型 // ALL-ROUNDER',
  SPEED: '极速型 // TOP-SPEED',
  DRIFT: '漂移型 // DRIFT KING',
};

export const MAX_UPGRADE_LEVEL = 5;
export const UPGRADE_PRICES = {
  engineLevel: 140,
  tiresLevel: 120,
  nitroLevel: 160,
} as const;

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
 *  - engine: +3% top speed & acceleration per level
 *  - tires:  +4% handling & drift charge per level
 *  - nitro:  +5% nitro charge efficiency per level
 */
export function resolveCarStats(car: CarConfig, upgrades: PlayerUpgrades): EffectiveCarStats {
  const engine = 1 + 0.03 * (upgrades.engineLevel - 1);
  const tires = 1 + 0.04 * (upgrades.tiresLevel - 1);
  const nitro = 1 + 0.05 * (upgrades.nitroLevel - 1);
  return {
    maxSpeed: car.baseMaxSpeed * engine,
    acceleration: car.baseAcceleration * engine,
    handling: car.baseHandling * tires,
    driftFactor: car.driftFactor * tires,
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
