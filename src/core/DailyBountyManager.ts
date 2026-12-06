import type { DailyBounty } from '../types/game';
import type { SaveManager } from '../ui/SaveManager';

export interface DailyRaceStats {
  driftSeconds: number;
  nearMisses: number;
  nitroUsed: boolean;
  won: boolean;
}

interface BountyTemplate {
  type: DailyBounty['type'];
  descriptionZh: string;
  descriptionEn: string;
  targetValue: number;
  rewardCoins: number;
}

const TEMPLATES: BountyTemplate[] = [
  {
    type: 'DRIFT_TIME',
    descriptionZh: '累计漂移 25 秒',
    descriptionEn: 'Drift for 25 seconds',
    targetValue: 25,
    rewardCoins: 120,
  },
  {
    type: 'WIN_RACE',
    descriptionZh: '赢得 1 场排位赛',
    descriptionEn: 'Win 1 ranked race',
    targetValue: 1,
    rewardCoins: 160,
  },
  {
    type: 'NEAR_MISS',
    descriptionZh: '完成 5 次擦身而过',
    descriptionEn: 'Score 5 near misses',
    targetValue: 5,
    rewardCoins: 110,
  },
  {
    type: 'NO_NITRO_WIN',
    descriptionZh: '不使用氮气赢下 1 场比赛',
    descriptionEn: 'Win a race without nitro',
    targetValue: 1,
    rewardCoins: 220,
  },
];

function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateSeed(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

/**
 * Local-only daily bounty board. Three tasks are deterministically generated
 * from the date, persisted through SaveManager and advanced by race events.
 */
export class DailyBountyManager {
  private readonly save: SaveManager;

  constructor(save: SaveManager) {
    this.save = save;
    this.ensureToday();
  }

  private generate(dateKey: string): DailyBounty[] {
    const seed = dateSeed(dateKey);
    const selected: DailyBounty[] = [];
    for (let i = 0; i < 3; i++) {
      const template = TEMPLATES[(seed + i) % TEMPLATES.length]!;
      if (selected.some((entry) => entry.type === template.type)) {
        const fallback = TEMPLATES.find(
          (candidate) => !selected.some((entry) => entry.type === candidate.type),
        );
        if (!fallback) break;
        selected.push(this.createBounty(dateKey, fallback, i, seed));
      } else {
        selected.push(this.createBounty(dateKey, template, i, seed));
      }
    }
    return selected;
  }

  private createBounty(
    dateKey: string,
    template: BountyTemplate,
    index: number,
    seed: number,
  ): DailyBounty {
    return {
      id: `${dateKey}-${index}-${seed % 99991}`,
      dateKey,
      descriptionZh: template.descriptionZh,
      descriptionEn: template.descriptionEn,
      type: template.type,
      targetValue: template.targetValue,
      currentValue: 0,
      rewardCoins: template.rewardCoins,
      claimed: false,
    };
  }

  ensureToday(): DailyBounty[] {
    const today = localDateKey();
    const existing = this.save.dailyBounties;
    if (
      existing.length === 3 &&
      existing.every((bounty) => bounty.dateKey === today)
    ) {
      return existing.slice();
    }
    const generated = this.generate(today);
    this.save.setDailyBounties(generated);
    return generated;
  }

  get bounties(): readonly DailyBounty[] {
    return this.ensureToday();
  }

  get claimableCount(): number {
    return this.bounties.filter(
      (bounty) => !bounty.claimed && bounty.currentValue >= bounty.targetValue,
    ).length;
  }

  recordRace(stats: DailyRaceStats): void {
    const bounties = this.ensureToday().map((bounty) => ({ ...bounty }));
    for (const bounty of bounties) {
      if (bounty.claimed) continue;
      if (bounty.type === 'DRIFT_TIME') {
        bounty.currentValue = Math.min(
          bounty.targetValue,
          bounty.currentValue + Math.floor(stats.driftSeconds),
        );
      } else if (bounty.type === 'WIN_RACE') {
        if (stats.won) {
          bounty.currentValue = Math.min(
            bounty.targetValue,
            bounty.currentValue + 1,
          );
        }
      } else if (bounty.type === 'NEAR_MISS') {
        bounty.currentValue = Math.min(
          bounty.targetValue,
          bounty.currentValue + Math.floor(stats.nearMisses),
        );
      } else if (bounty.type === 'NO_NITRO_WIN') {
        if (stats.won && !stats.nitroUsed) {
          bounty.currentValue = Math.min(
            bounty.targetValue,
            bounty.currentValue + 1,
          );
        }
      }
    }
    this.save.setDailyBounties(bounties);
  }

  claim(id: string): number {
    const bounties = this.ensureToday().map((bounty) => ({ ...bounty }));
    const bounty = bounties.find((entry) => entry.id === id);
    if (!bounty || bounty.claimed || bounty.currentValue < bounty.targetValue) {
      return 0;
    }
    bounty.claimed = true;
    this.save.setDailyBounties(bounties);
    this.save.addCoins(bounty.rewardCoins);
    return bounty.rewardCoins;
  }
}
