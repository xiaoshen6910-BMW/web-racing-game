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
  // --- STREET & WAGON -------------------------------------------------
  {
    id: 'supra-98',
    name: 'SUPRA-98',
    model: 'supra-98',
    archetype: 'SPEED',
    group: 'STREET',
    baseMaxSpeed: 67,
    baseAcceleration: 27,
    baseHandling: 2.35,
    driftFactor: 1.12,
    primaryColor: '#ff8a00',
    accentColor: '#ffe08a',
    unlockCost: 0,
    description: '九十年代日系黄金时代的直线图腾，铸铁直六与双涡轮的暴力组合，高速再加速依旧凶猛。',
    advantageTag: '漂移充能 +20%',
    recommendedTracks: ['蒙扎', '银石'],
  },
  {
    id: 'm3-gtr',
    name: 'M3-GTR',
    model: 'm3-gtr',
    archetype: 'BALANCED',
    group: 'STREET',
    baseMaxSpeed: 65,
    baseAcceleration: 26.5,
    baseHandling: 2.6,
    driftFactor: 1.16,
    primaryColor: '#c8d2df',
    accentColor: '#3f7fff',
    unlockCost: 550,
    description: '德系双门街霸，高转自然吸气与后驱底盘在弯心保持纯粹沟通感，宽体姿态极具压迫力。',
    advantageTag: '出弯小喷加速度更强',
    recommendedTracks: ['斯帕', '纽北'],
  },
  {
    id: 'gtr-r34',
    name: 'GTR-R34',
    model: 'gtr-r34',
    archetype: 'BALANCED',
    group: 'STREET',
    baseMaxSpeed: 70,
    baseAcceleration: 30,
    baseHandling: 2.72,
    driftFactor: 1.16,
    primaryColor: '#7f93ad',
    accentColor: '#ff334d',
    unlockCost: 2600,
    description: '东瀛四驱战神，双涡轮与智能四驱把每一匹马力钉在路面，出弯像被弹射出去。',
    advantageTag: '四驱出弯稳定抓地',
    recommendedTracks: ['铃鹿', '上海'],
  },
  {
    id: 'rs6-avant',
    name: 'RS6-AVANT',
    model: 'rs6-avant',
    archetype: 'SPEED',
    group: 'STREET',
    baseMaxSpeed: 73,
    baseAcceleration: 28,
    baseHandling: 2.55,
    driftFactor: 1.18,
    primaryColor: '#5b6572',
    accentColor: '#f4f7ff',
    unlockCost: 3600,
    description: '修长猎装车顶下藏着双涡轮V8，既能满载巡航，也能在直道把超跑逼到后视镜里。',
    advantageTag: '猎装车身 + 直线稳定',
    recommendedTracks: ['蒙扎', '萨尔特'],
  },
  // --- OFF-ROAD & RALLY -----------------------------------------------
  {
    id: 'wrx-rally',
    name: 'WRX-RALLY',
    model: 'wrx-rally',
    archetype: 'BALANCED',
    group: 'OFFROAD',
    baseMaxSpeed: 64,
    baseAcceleration: 29,
    baseHandling: 2.7,
    driftFactor: 1.3,
    primaryColor: '#1f6dff',
    accentColor: '#ffd23f',
    unlockCost: 0,
    description: '拉力血统的宽体轿车，四驱与长行程悬挂让它在雨地和碎石上依旧敢于全油门。',
    advantageTag: '雨天全抓地力',
    recommendedTracks: ['银石', '斯帕'],
  },
  {
    id: 'baja-truck',
    name: 'BAJA-TRUCK',
    model: 'baja-truck',
    archetype: 'BALANCED',
    group: 'OFFROAD',
    baseMaxSpeed: 62,
    baseAcceleration: 30,
    baseHandling: 2.6,
    driftFactor: 1.35,
    primaryColor: '#ff7a1a',
    accentColor: '#2b3038',
    unlockCost: 2200,
    description: '高底盘皮卡化身沙丘猛兽，外露防滚架与后斗备胎宣示它从不挑路，只怕路太短。',
    advantageTag: '重装碰撞推挤',
    recommendedTracks: ['卡亚拉米', '极地冰川'],
  },
  {
    id: 'g63-offroad',
    name: 'G63-OFFROAD',
    model: 'g63-offroad',
    archetype: 'BALANCED',
    group: 'OFFROAD',
    baseMaxSpeed: 58,
    baseAcceleration: 27,
    baseHandling: 2.45,
    driftFactor: 1.25,
    primaryColor: '#22262b',
    accentColor: '#d7ff4d',
    unlockCost: 3400,
    description: '方盒子硬派越野标杆，三把锁与高离地间隙让它征服泥沼，车顶探照灯撕开黑夜。',
    advantageTag: '越野底盘 + 雨战免疫',
    recommendedTracks: ['极地冰川', '卡亚拉米'],
  },
  {
    id: 'dakar-buggy',
    name: 'DAKAR-BUGGY',
    model: 'dakar-buggy',
    archetype: 'DRIFT',
    group: 'OFFROAD',
    baseMaxSpeed: 61,
    baseAcceleration: 31,
    baseHandling: 2.8,
    driftFactor: 1.32,
    primaryColor: '#d9ff2f',
    accentColor: '#ff4d1c',
    unlockCost: 4600,
    description: '管架沙丘越野车，超长悬挂与大尺寸越野胎把每一次落地都化成下一次起跳的蓄力。',
    advantageTag: '沙丘悬挂 + 大质量',
    recommendedTracks: ['卡亚拉米', '极地冰川'],
  },
  // --- HYPERCARS -------------------------------------------------------
  {
    id: 'svj-bull',
    name: 'SVJ-BULL',
    model: 'svj-bull',
    archetype: 'SPEED',
    group: 'HYPER',
    baseMaxSpeed: 74,
    baseAcceleration: 29,
    baseHandling: 2.55,
    driftFactor: 1.2,
    primaryColor: '#63c91f',
    accentColor: '#b6ff4d',
    unlockCost: 2200,
    description: '意式大牛以自然吸气V12嘶吼，主动空气动力学与四驱让蛮力拥有锋利的弯道形状。',
    advantageTag: '极速氮气爆发',
    recommendedTracks: ['蒙扎', '斯帕'],
  },
  {
    id: 'f40-scuderia',
    name: 'F40-SCUDERIA',
    model: 'f40-scuderia',
    archetype: 'SPEED',
    group: 'HYPER',
    baseMaxSpeed: 72,
    baseAcceleration: 28.5,
    baseHandling: 2.45,
    driftFactor: 1.1,
    primaryColor: '#ff1e2d',
    accentColor: '#ffe15a',
    unlockCost: 1600,
    description: '经典跃马纯粹到没有多余电子系统，双涡轮V8与轻量化车身把机械暴力直接交给车手。',
    advantageTag: '经典高转自吸',
    recommendedTracks: ['摩纳哥', '铃鹿'],
  },
  {
    id: 'jesko-abs',
    name: 'JESKO-ABS',
    model: 'jesko-abs',
    archetype: 'SPEED',
    group: 'HYPER',
    baseMaxSpeed: 81,
    baseAcceleration: 33,
    baseHandling: 2.7,
    driftFactor: 1.11,
    primaryColor: '#f4f6fb',
    accentColor: '#2196ff',
    unlockCost: 5100,
    description: '瑞典极速幽灵，巨型双层尾翼与九速变速箱为绝对极速服务，直道尽头才是它的起点。',
    advantageTag: '最高极速上限',
    recommendedTracks: ['萨尔特', '蒙扎'],
  },
  {
    id: 'chiron-ss',
    name: 'CHIRON-SS',
    model: 'chiron-ss',
    archetype: 'SPEED',
    group: 'HYPER',
    baseMaxSpeed: 84,
    baseAcceleration: 34,
    baseHandling: 2.62,
    driftFactor: 1.08,
    primaryColor: '#113a72',
    accentColor: '#d7b56d',
    unlockCost: 6500,
    description: 'W16四涡轮陆地飞行器，超宽车尾与C形车身切开空气，用蛮横扭矩重写直线秩序。',
    advantageTag: 'W16 直线统治',
    recommendedTracks: ['萨尔特', '蒙扎'],
  },
  // --- FORMULA & PROTO -------------------------------------------------
  {
    id: 'f1-veloce',
    name: 'F1-VELOCE',
    model: 'f1-veloce',
    archetype: 'BALANCED',
    group: 'FORMULA',
    baseMaxSpeed: 78,
    baseAcceleration: 32,
    baseHandling: 3.3,
    driftFactor: 0.82,
    primaryColor: '#18e7ef',
    accentColor: '#0a1018',
    unlockCost: 4200,
    description: '现代F1开放式座舱机器，外露轮组、Halo与双层尾翼共同制造恐怖下压力，弯速如轨道车。',
    advantageTag: '极致弯道下压力',
    recommendedTracks: ['银石', '斯帕'],
  },
  {
    id: 'f1-legend',
    name: 'F1-LEGEND',
    model: 'f1-legend',
    archetype: 'BALANCED',
    group: 'FORMULA',
    baseMaxSpeed: 74,
    baseAcceleration: 30,
    baseHandling: 3.15,
    driftFactor: 0.86,
    primaryColor: '#f2f4f7',
    accentColor: '#d7192d',
    unlockCost: 0,
    description: '红白涂装的经典F1赛车，机械抓地与高转声浪没有电子滤镜，献给纯粹的速度信仰。',
    advantageTag: '经典机械抓地',
    recommendedTracks: ['摩纳哥', '银石'],
  },
  {
    id: 'apex-proto',
    name: 'APEX-PROTO',
    model: 'apex-lmp',
    archetype: 'BALANCED',
    group: 'FORMULA',
    baseMaxSpeed: 82,
    baseAcceleration: 33,
    baseHandling: 3.2,
    driftFactor: 0.85,
    primaryColor: '#e9ffff',
    accentColor: '#00f0ff',
    unlockCost: 7000,
    description: '勒芒LMP1原型车，封闭座舱与巨型扩散器把空气变成下压力，长距离依旧冷静而致命。',
    advantageTag: '原型车空力效率',
    recommendedTracks: ['萨尔特', '斯帕'],
  },
  {
    id: 'valkyrie-amr',
    name: 'VALKYRIE-AMR',
    model: 'valkyrie-amr',
    archetype: 'SPEED',
    group: 'FORMULA',
    baseMaxSpeed: 80,
    baseAcceleration: 33,
    baseHandling: 3.25,
    driftFactor: 0.84,
    primaryColor: '#b8ff2f',
    accentColor: '#0b0d12',
    unlockCost: 6000,
    description: '极致空气动力学赛道机器，车身每一道曲面都在制造下压力，高速弯几乎不产生侧滑。',
    advantageTag: '赛道级空气动力学',
    recommendedTracks: ['斯帕', '银石'],
  },
] as const;

export const CAR_GROUP_ORDER: readonly import('../types/game').CarGroup[] = [
  'STREET',
  'OFFROAD',
  'HYPER',
  'FORMULA',
];

export const CAR_GROUP_LABELS: Record<import('../types/game').CarGroup, string> = {
  STREET: '街头与旅行组',
  OFFROAD: '硬派越野与拉力组',
  HYPER: '旗舰顶级超跑组',
  FORMULA: '方程式与原型组',
};

/** Short tab captions that stay on one line in the narrow machine column. */
export const CAR_GROUP_TAB_LABELS: Record<import('../types/game').CarGroup, string> = {
  STREET: '街头/旅行',
  OFFROAD: '硬派越野',
  HYPER: '顶级超跑',
  FORMULA: 'F1/原型',
};

/** Both of these are playable without spending credits. */
export const DEFAULT_UNLOCKED_CAR_IDS: readonly string[] = [
  'supra-98',
  'wrx-rally',
  'f40-scuderia',
  'f1-legend',
];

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
  const group = car.group;
  const hyperSpeed = group === 'HYPER' ? 1.055 : group === 'FORMULA' ? 1.02 : 1;
  const formulaGrip = group === 'FORMULA' ? 1.14 : 1;
  const formulaDrift = group === 'FORMULA' ? 0.7 : 1;
  return {
    maxSpeed: car.baseMaxSpeed * engine * hyperSpeed * (1 + gear * 0.06),
    acceleration: car.baseAcceleration * engine * (1 - gear * 0.08),
    handling: car.baseHandling * tires * formulaGrip * (1 + grip * 0.05),
    driftFactor: car.driftFactor * tires * formulaDrift * (1 - grip * 0.1),
    nitroEfficiency: nitro,
    driftChargeMultiplier: group === 'STREET' ? 1.2 : 1,
    miniBoostMultiplier: group === 'STREET' ? 1.18 : 1,
    nitroBoostMultiplier: group === 'HYPER' ? 1.22 : group === 'FORMULA' ? 1.1 : 1,
    downforceMultiplier: group === 'FORMULA' ? 1.5 : group === 'HYPER' ? 1.15 : group === 'OFFROAD' ? 1.02 : 1.08,
    collisionMass:
      group === 'OFFROAD' ? 1.7 : group === 'HYPER' ? 1.08 : group === 'FORMULA' ? 0.84 : 1,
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
