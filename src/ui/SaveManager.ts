import type {
  BestLapRecord,
  ChampionshipState,
  DailyBounty,
  FlameColor,
  CosmeticId,
  GhostFrame,
  PlayerSaveData,
  PlayerUpgrades,
  ProTuningConfig,
  UpgradeKeyLike,
  VisualCustomConfig,
  WeatherType,
  WheelStyle,
} from '../types/game';
import {
  CARS,
  COSMETIC_ITEMS,
  DEFAULT_UNLOCKED_CAR_IDS,
  getDefaultUpgrades,
  isKnownCarId,
  MAX_UPGRADE_LEVEL,
} from '../config/cars';
import { TRACKS } from '../config/tracks';

const SAVE_KEY = 'neon-velocity-save-v1';

const DEFAULT_UNLOCKED_TRACK_IDS: readonly string[] = TRACKS.map(
  (track) => track.id,
);
const LEGACY_UNLOCKED_TRACK_IDS: readonly string[] = DEFAULT_UNLOCKED_TRACK_IDS;
const DEFAULT_VISUAL: VisualCustomConfig = {
  bodyColor: '#ff8a00',
  underglowColor: '#00f0ff',
  wheelStyle: 'MULTI_SPOKE',
  flameColor: 'CYAN_BLUE',
};

const DEFAULT_TUNING: ProTuningConfig = {
  gripVsDrift: 0,
  accelVsTopSpeed: 0,
};

const DEFAULT_CHAMPIONSHIP: ChampionshipState = {
  tier: 'ROOKIE',
  currentRound: 0,
  standings: {},
};

function clampUpgradeLevel(value: unknown): number {
  const level = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 1;
  return Math.min(MAX_UPGRADE_LEVEL, Math.max(1, level));
}

function clampTuning(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(-1, value))
    : 0;
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function isGhostFrameArray(value: unknown): value is GhostFrame[] {
  return Array.isArray(value) && value.every((frame) => {
    if (!frame || typeof frame !== 'object') return false;
    const f = frame as GhostFrame;
    return (
      Number.isFinite(f.time) &&
      Number.isFinite(f.x) &&
      Number.isFinite(f.y) &&
      Number.isFinite(f.z) &&
      Number.isFinite(f.heading)
    );
  });
}

function isWeather(value: unknown): value is WeatherType {
  return (
    value === 'DAYLIGHT_CLEAR' ||
    value === 'SUNSET_CLEAR' ||
    value === 'MIDNIGHT_NEON' ||
    value === 'HEAVY_RAIN'
  );
}

function isWheelStyle(value: unknown): value is WheelStyle {
  return value === 'SPOKE_5' || value === 'MULTI_SPOKE' || value === 'AERO_DISC';
}

function isFlameColor(value: unknown): value is FlameColor {
  return (
    value === 'CYAN_BLUE' ||
    value === 'NEON_PURPLE' ||
    value === 'SOLAR_GOLD' ||
    value === 'TOXIC_GREEN'
  );
}

function sanitizeVisual(value: unknown, fallbackColor: string): VisualCustomConfig {
  const source = value && typeof value === 'object' ? (value as Partial<VisualCustomConfig>) : {};
  return {
    bodyColor: isColor(source.bodyColor) ? source.bodyColor : fallbackColor,
    underglowColor:
      source.underglowColor === 'NONE' || isColor(source.underglowColor)
        ? source.underglowColor
        : DEFAULT_VISUAL.underglowColor,
    wheelStyle: isWheelStyle(source.wheelStyle) ? source.wheelStyle : DEFAULT_VISUAL.wheelStyle,
    flameColor: isFlameColor(source.flameColor) ? source.flameColor : DEFAULT_VISUAL.flameColor,
  };
}

function sanitizeTuning(value: unknown): ProTuningConfig {
  const source = value && typeof value === 'object' ? (value as Partial<ProTuningConfig>) : {};
  return {
    gripVsDrift: clampTuning(source.gripVsDrift),
    accelVsTopSpeed: clampTuning(source.accelVsTopSpeed),
  };
}

function sanitizeBounties(value: unknown): DailyBounty[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is DailyBounty => {
    if (!entry || typeof entry !== 'object') return false;
    const bounty = entry as DailyBounty;
    return (
      typeof bounty.id === 'string' &&
      typeof bounty.dateKey === 'string' &&
      typeof bounty.descriptionZh === 'string' &&
      typeof bounty.descriptionEn === 'string' &&
      (bounty.type === 'DRIFT_TIME' ||
        bounty.type === 'WIN_RACE' ||
        bounty.type === 'NEAR_MISS' ||
        bounty.type === 'NO_NITRO_WIN') &&
      Number.isFinite(bounty.targetValue) &&
      Number.isFinite(bounty.currentValue) &&
      Number.isFinite(bounty.rewardCoins)
    );
  }).map((bounty) => ({
    ...bounty,
    targetValue: Math.max(1, Math.floor(bounty.targetValue)),
    currentValue: Math.max(0, Math.floor(bounty.currentValue)),
    rewardCoins: Math.max(1, Math.floor(bounty.rewardCoins)),
    claimed: Boolean(bounty.claimed),
  }));
}

function sanitizeChampionship(value: unknown): ChampionshipState {
  const source = value && typeof value === 'object' ? (value as Partial<ChampionshipState>) : {};
  const tier =
    source.tier === 'MASTER' || source.tier === 'LEGEND' || source.tier === 'ROOKIE'
      ? source.tier
      : DEFAULT_CHAMPIONSHIP.tier;
  const standings: { [id: string]: number } = {};
  if (source.standings && typeof source.standings === 'object') {
    for (const [id, points] of Object.entries(source.standings)) {
      if (typeof points === 'number' && Number.isFinite(points)) {
        standings[id] = Math.max(0, Math.floor(points));
      }
    }
  }
  return {
    tier,
    currentRound: Math.min(2, Math.max(0, Math.floor(Number(source.currentRound) || 0))),
    standings,
  };
}

function sanitizeGhostChallenges(value: unknown): PlayerSaveData['ghostChallenges'] {
  const output: PlayerSaveData['ghostChallenges'] = {};
  if (!value || typeof value !== 'object') return output;
  for (const [trackId, entry] of Object.entries(value)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Partial<BestLapRecord & { label?: string }>;
    if (
      typeof record.timeMs === 'number' &&
      record.timeMs > 0 &&
      isGhostFrameArray(record.ghostFrames) &&
      record.ghostFrames.length >= 2
    ) {
      output[trackId] = {
        timeMs: Math.round(record.timeMs),
        ghostFrames: record.ghostFrames,
        label: typeof record.label === 'string' ? record.label.slice(0, 40) : undefined,
      };
    }
  }
  return output;
}

function sanitizeCosmetics(value: unknown): PlayerSaveData['cosmetics'] {
  const source = value && typeof value === 'object'
    ? (value as Partial<PlayerSaveData['cosmetics']>)
    : {};
  const known = new Set(COSMETIC_ITEMS.map((item) => item.id));
  const owned = Array.isArray(source.owned)
    ? source.owned.filter((id): id is CosmeticId => typeof id === 'string' && known.has(id as CosmeticId))
    : [];
  return {
    owned: Array.from(new Set(owned)),
    neonTrail: owned.includes('neon-trail') && Boolean(source.neonTrail),
    widebodyKit: owned.includes('widebody-kit') && Boolean(source.widebodyKit),
  };
}

/**
 * Persistent player profile.
 * V2 fields are merged over the V1 shape; V1 coins, unlocks, upgrades and best
 * laps are never discarded when the newer fields are introduced.
 */
export class SaveManager {
  private data: PlayerSaveData;

  constructor() {
    this.data = this.read();
    this.normalize();
    this.write();
  }

  private createDefault(): PlayerSaveData {
    const upgrades: PlayerSaveData['upgrades'] = {};
    for (const car of CARS) upgrades[car.id] = getDefaultUpgrades();
    return {
      coins: 0,
      unlockedCars: [...DEFAULT_UNLOCKED_CAR_IDS],
      selectedCarId: CARS[0]!.id,
      selectedColor: CARS[0]!.primaryColor,
      upgrades,
      bestLapRecords: {},
      weather: 'MIDNIGHT_NEON',
      visualCustom: {
        ...DEFAULT_VISUAL,
        bodyColor: CARS[0]!.primaryColor,
      },
      proTuning: { ...DEFAULT_TUNING },
      cosmetics: { owned: [], neonTrail: false, widebodyKit: false },
      dailyBounties: [],
      championship: { ...DEFAULT_CHAMPIONSHIP, standings: {} },
      ghostChallenges: {},
      unlockedTracks: [...DEFAULT_UNLOCKED_TRACK_IDS],
    };
  }

  private read(): PlayerSaveData {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return this.createDefault();
      const parsed = JSON.parse(raw) as Partial<PlayerSaveData>;
      if (!parsed || typeof parsed !== 'object') return this.createDefault();
      const base = this.createDefault();
      const selectedColor = isColor(parsed.selectedColor)
        ? parsed.selectedColor
        : base.selectedColor;
      return {
        coins: typeof parsed.coins === 'number' && parsed.coins >= 0 ? Math.floor(parsed.coins) : 0,
        unlockedCars: Array.isArray(parsed.unlockedCars)
          ? parsed.unlockedCars.filter((id): id is string => typeof id === 'string')
          : base.unlockedCars,
        selectedCarId:
          typeof parsed.selectedCarId === 'string' ? parsed.selectedCarId : base.selectedCarId,
        selectedColor,
        upgrades: parsed.upgrades && typeof parsed.upgrades === 'object' ? parsed.upgrades : base.upgrades,
        bestLapRecords:
          parsed.bestLapRecords && typeof parsed.bestLapRecords === 'object'
            ? parsed.bestLapRecords
            : base.bestLapRecords,
        weather: isWeather(parsed.weather) ? parsed.weather : base.weather,
        visualCustom: sanitizeVisual(parsed.visualCustom, selectedColor),
        proTuning: sanitizeTuning(parsed.proTuning),
        cosmetics: sanitizeCosmetics(parsed.cosmetics),
        dailyBounties: sanitizeBounties(parsed.dailyBounties),
        championship: sanitizeChampionship(parsed.championship),
        ghostChallenges: sanitizeGhostChallenges(parsed.ghostChallenges),
        unlockedTracks: Array.isArray(parsed.unlockedTracks)
          ? parsed.unlockedTracks.filter((id): id is string => typeof id === 'string')
          : [...LEGACY_UNLOCKED_TRACK_IDS],
      };
    } catch {
      return this.createDefault();
    }
  }

  private normalize(): void {
    if (!Array.isArray(this.data.unlockedCars)) this.data.unlockedCars = [];
    // Old saves may reference retired machine ids; keep only real machines
    // and always grant the two starter cars.
    this.data.unlockedCars = this.data.unlockedCars.filter(isKnownCarId);
    for (const id of DEFAULT_UNLOCKED_CAR_IDS) {
      if (!this.data.unlockedCars.includes(id)) this.data.unlockedCars.push(id);
    }
    this.data.unlockedCars = Array.from(new Set(this.data.unlockedCars));
    if (!this.data.upgrades || typeof this.data.upgrades !== 'object') this.data.upgrades = {};
    for (const car of CARS) {
      const existing = this.data.upgrades[car.id];
      this.data.upgrades[car.id] = {
        engineLevel: clampUpgradeLevel(existing?.engineLevel),
        tiresLevel: clampUpgradeLevel(existing?.tiresLevel),
        nitroLevel: clampUpgradeLevel(existing?.nitroLevel),
      };
    }
    if (
      !isKnownCarId(this.data.selectedCarId) ||
      !this.data.unlockedCars.includes(this.data.selectedCarId)
    ) {
      this.data.selectedCarId = this.data.unlockedCars[0] ?? CARS[0]!.id;
    }
    if (!isColor(this.data.selectedColor)) {
      this.data.selectedColor = CARS[0]!.primaryColor;
    }
    if (!this.data.bestLapRecords || typeof this.data.bestLapRecords !== 'object') {
      this.data.bestLapRecords = {};
    }
    for (const trackId of Object.keys(this.data.bestLapRecords)) {
      const record = this.data.bestLapRecords[trackId];
      if (
        !record ||
        typeof record.timeMs !== 'number' ||
        record.timeMs <= 0 ||
        !isGhostFrameArray(record.ghostFrames) ||
        record.ghostFrames.length < 2
      ) {
        delete this.data.bestLapRecords[trackId];
      }
    }
    if (!isWeather(this.data.weather)) {
      this.data.weather = 'MIDNIGHT_NEON';
    }
    this.data.visualCustom = sanitizeVisual(this.data.visualCustom, this.data.selectedColor);
    // Keep the legacy paint field and the V2 paint field in sync.
    this.data.visualCustom.bodyColor = this.data.selectedColor;
    this.data.proTuning = sanitizeTuning(this.data.proTuning);
    this.data.cosmetics = sanitizeCosmetics(this.data.cosmetics);
    this.data.dailyBounties = sanitizeBounties(this.data.dailyBounties);
    this.data.championship = sanitizeChampionship(this.data.championship);
    this.data.ghostChallenges = sanitizeGhostChallenges(this.data.ghostChallenges);
    const knownTracks = new Set(TRACKS.map((track) => track.id));
    this.data.unlockedTracks = Array.isArray(this.data.unlockedTracks)
      ? this.data.unlockedTracks.filter((id) => knownTracks.has(id))
      : [];
    for (const id of DEFAULT_UNLOCKED_TRACK_IDS) {
      if (!this.data.unlockedTracks.includes(id)) this.data.unlockedTracks.push(id);
    }
    this.data.unlockedTracks = Array.from(new Set(this.data.unlockedTracks));
  }

  private write(): void {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.data));
    } catch {
      /* storage can be unavailable or full; the game still runs */
    }
  }

  get coins(): number {
    return this.data.coins;
  }

  get selectedCarId(): string {
    return this.data.selectedCarId;
  }

  get selectedColor(): string {
    return this.data.selectedColor;
  }

  get unlockedCars(): readonly string[] {
    return this.data.unlockedCars;
  }

  get allBestLaps(): Readonly<PlayerSaveData['bestLapRecords']> {
    return this.data.bestLapRecords;
  }

  get weather(): WeatherType {
    return this.data.weather;
  }

  get visualCustom(): Readonly<VisualCustomConfig> {
    return this.data.visualCustom;
  }

  get proTuning(): Readonly<ProTuningConfig> {
    return this.data.proTuning;
  }

  get cosmetics(): Readonly<PlayerSaveData['cosmetics']> {
    return this.data.cosmetics;
  }

  get dailyBounties(): readonly DailyBounty[] {
    return this.data.dailyBounties;
  }

  get championship(): Readonly<ChampionshipState> {
    return this.data.championship;
  }

  isCarUnlocked(carId: string): boolean {
    return this.data.unlockedCars.includes(carId);
  }

  get unlockedTracks(): readonly string[] {
    return this.data.unlockedTracks;
  }

  isTrackUnlocked(trackId: string): boolean {
    return this.data.unlockedTracks.includes(trackId);
  }

  unlockTrack(trackId: string): boolean {
    if (!TRACKS.some((track) => track.id === trackId)) return false;
    if (this.isTrackUnlocked(trackId)) return false;
    this.data.unlockedTracks.push(trackId);
    this.write();
    return true;
  }

  getUpgrades(carId: string): PlayerUpgrades {
    return (
      this.data.upgrades[carId] ?? {
        engineLevel: 1,
        tiresLevel: 1,
        nitroLevel: 1,
      }
    );
  }

  setUpgrade(carId: string, key: UpgradeKeyLike, level: number): void {
    if (!this.data.upgrades[carId]) this.data.upgrades[carId] = getDefaultUpgrades();
    this.data.upgrades[carId][key] = clampUpgradeLevel(level);
    this.write();
  }

  setSelectedCar(carId: string): void {
    if (!this.isCarUnlocked(carId)) return;
    this.data.selectedCarId = carId;
    this.write();
  }

  setSelectedColor(color: string): void {
    if (!isColor(color)) return;
    this.data.selectedColor = color;
    this.data.visualCustom.bodyColor = color;
    this.write();
  }

  setWeather(weather: WeatherType): void {
    if (!isWeather(weather)) return;
    this.data.weather = weather;
    this.write();
  }

  setUnderglowColor(color: string): void {
    if (color !== 'NONE' && !isColor(color)) return;
    this.data.visualCustom.underglowColor = color;
    this.write();
  }

  setWheelStyle(style: WheelStyle): void {
    if (!isWheelStyle(style)) return;
    this.data.visualCustom.wheelStyle = style;
    this.write();
  }

  setFlameColor(color: FlameColor): void {
    if (!isFlameColor(color)) return;
    this.data.visualCustom.flameColor = color;
    this.write();
  }

  setProTuning(tuning: ProTuningConfig): void {
    this.data.proTuning = sanitizeTuning(tuning);
    this.write();
  }

  ownsCosmetic(id: CosmeticId): boolean {
    return this.data.cosmetics.owned.includes(id);
  }

  purchaseCosmetic(id: CosmeticId): boolean {
    const item = COSMETIC_ITEMS.find((entry) => entry.id === id);
    if (!item || this.ownsCosmetic(id)) return false;
    if (!this.spendCoins(item.cost)) return false;
    this.data.cosmetics.owned.push(id);
    if (id === 'neon-trail') this.data.cosmetics.neonTrail = true;
    if (id === 'widebody-kit') this.data.cosmetics.widebodyKit = true;
    this.write();
    return true;
  }

  setCosmeticEquipped(id: CosmeticId, equipped: boolean): void {
    if (!this.ownsCosmetic(id)) return;
    if (id === 'neon-trail') this.data.cosmetics.neonTrail = equipped;
    if (id === 'widebody-kit') this.data.cosmetics.widebodyKit = equipped;
    this.write();
  }

  setDailyBounties(bounties: DailyBounty[]): void {
    this.data.dailyBounties = sanitizeBounties(bounties);
    this.write();
  }

  setChampionship(state: ChampionshipState): void {
    this.data.championship = sanitizeChampionship(state);
    this.write();
  }

  getGhostChallenge(trackId: string): (BestLapRecord & { label?: string }) | null {
    return this.data.ghostChallenges[trackId] ?? null;
  }

  setGhostChallenge(trackId: string, record: BestLapRecord & { label?: string }): void {
    if (record.ghostFrames.length < 2) return;
    this.data.ghostChallenges[trackId] = {
      timeMs: Math.round(record.timeMs),
      ghostFrames: record.ghostFrames,
      label: record.label?.slice(0, 40),
    };
    this.write();
  }

  clearGhostChallenge(trackId: string): void {
    delete this.data.ghostChallenges[trackId];
    this.write();
  }

  addCoins(amount: number): void {
    if (!Number.isFinite(amount) || amount === 0) return;
    this.data.coins = Math.max(0, Math.floor(this.data.coins + amount));
    this.write();
  }

  spendCoins(amount: number): boolean {
    if (!Number.isFinite(amount) || amount < 0) return false;
    if (this.data.coins < amount) return false;
    this.data.coins -= Math.floor(amount);
    this.write();
    return true;
  }

  grantCar(carId: string): boolean {
    const car = CARS.find((candidate) => candidate.id === carId);
    if (!car || this.isCarUnlocked(carId)) return false;
    this.data.unlockedCars.push(carId);
    this.write();
    return true;
  }

  unlockCar(carId: string): boolean {
    const car = CARS.find((candidate) => candidate.id === carId);
    if (!car || this.isCarUnlocked(carId)) return false;
    if (!this.spendCoins(car.unlockCost)) return false;
    this.data.unlockedCars.push(carId);
    this.write();
    return true;
  }

  getBestLap(trackId: string): BestLapRecord | null {
    return this.data.bestLapRecords[trackId] ?? null;
  }

  recordLap(trackId: string, timeMs: number, ghostFrames: GhostFrame[]): boolean {
    if (!Number.isFinite(timeMs) || timeMs <= 0 || ghostFrames.length < 2) return false;
    const existing = this.data.bestLapRecords[trackId];
    if (existing && existing.timeMs <= timeMs) return false;
    this.data.bestLapRecords[trackId] = {
      timeMs: Math.round(timeMs),
      ghostFrames,
    };
    this.write();
    return true;
  }
}
