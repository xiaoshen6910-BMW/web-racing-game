import type { BotProfile } from './BotDriver';
import { BotDriver } from './BotDriver';

/**
 * Three aggressive pursuit units. They reuse the stable spline-following AI
 * but run a higher speed / cornering envelope so they close the gap on the
 * player instead of simply circulating with the normal rivals.
 */
export const POLICE_PROFILES: readonly BotProfile[] = [
  {
    name: 'POLICE-1',
    model: 'm3-gtr',
    maxSpeed: 77,
    acceleration: 33,
    handling: 2.9,
    driftFactor: 1.08,
    paint: '#dfe9f5',
    accent: '#ff3b4e',
    skill: 0.97,
    baseOffset: 0.8,
    archetype: 'SPEED',
  },
  {
    name: 'POLICE-2',
    model: 'r8-v10',
    maxSpeed: 76,
    acceleration: 32,
    handling: 2.85,
    driftFactor: 1.06,
    paint: '#101722',
    accent: '#4aa8ff',
    skill: 0.95,
    baseOffset: -1.2,
    archetype: 'SPEED',
  },
  {
    name: 'POLICE-3',
    model: 'amg-gt',
    maxSpeed: 75,
    acceleration: 32.5,
    handling: 2.8,
    driftFactor: 1.1,
    paint: '#f4f6fb',
    accent: '#ff3b4e',
    skill: 0.93,
    baseOffset: 2.2,
    archetype: 'BALANCED',
  },
] as const;

export class PoliceBot extends BotDriver {
  constructor(index: number) {
    super(POLICE_PROFILES[index % POLICE_PROFILES.length]!, 200 + index);
  }
}
