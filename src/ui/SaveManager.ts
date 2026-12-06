import type {
  BestLapRecord,
  GhostFrame,
  PlayerSaveData,
  PlayerUpgrades,
  UpgradeKeyLike,
} from '../types/game';
import {
  CARS,
  DEFAULT_UNLOCKED_CAR_IDS,
  getDefaultUpgrades,
  isKnownCarId,
  MAX_UPGRADE_LEVEL,
} from '../config/cars';

const SAVE_KEY = 'neon-velocity-save-v1';

function clampUpgradeLevel(value: unknown): number {
  const level = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 1;
  return Math.min(MAX_UPGRADE_LEVEL, Math.max(1, level));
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

/**
 * Persistent player profile.
 * The save shape follows PlayerSaveData exactly, so coins, unlocks,
 * upgrades and ghost records survive page refreshes.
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
    };
  }

  private read(): PlayerSaveData {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return this.createDefault();
      const parsed = JSON.parse(raw) as Partial<PlayerSaveData>;
      if (!parsed || typeof parsed !== 'object') return this.createDefault();
      const base = this.createDefault();
      return {
        coins: typeof parsed.coins === 'number' && parsed.coins >= 0 ? Math.floor(parsed.coins) : 0,
        unlockedCars: Array.isArray(parsed.unlockedCars)
          ? parsed.unlockedCars.filter((id): id is string => typeof id === 'string')
          : base.unlockedCars,
        selectedCarId: typeof parsed.selectedCarId === 'string' ? parsed.selectedCarId : base.selectedCarId,
        selectedColor: typeof parsed.selectedColor === 'string' ? parsed.selectedColor : base.selectedColor,
        upgrades: parsed.upgrades && typeof parsed.upgrades === 'object' ? parsed.upgrades : base.upgrades,
        bestLapRecords:
          parsed.bestLapRecords && typeof parsed.bestLapRecords === 'object'
            ? parsed.bestLapRecords
            : base.bestLapRecords,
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
    if (!/^#[0-9a-f]{6}$/i.test(this.data.selectedColor)) {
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

  isCarUnlocked(carId: string): boolean {
    return this.data.unlockedCars.includes(carId);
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
    if (!/^#[0-9a-f]{6}$/i.test(color)) return;
    this.data.selectedColor = color;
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
