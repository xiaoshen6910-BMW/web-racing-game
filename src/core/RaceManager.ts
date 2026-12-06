import * as THREE from 'three';
import type {
  BestLapRecord,
  CarConfig,
  DriveInput,
  GameMode,
  RaceResult,
  RaceStanding,
} from '../types/game';
import type { TrackPath, TrackView } from './TrackBuilder';
import { VehiclePhysics } from './Physics';
import { CarMesh } from './CarMesh';
import { BotDriver, BOT_PROFILES } from '../ai/BotDriver';
import type { BotSensor } from '../ai/BotDriver';
import { GhostRecorder } from '../ai/GhostRecorder';
import type { HudManager, MinimapCar } from '../ui/HudManager';
import type { SynthAudio } from '../audio/SynthAudio';
import type { SaveManager } from '../ui/SaveManager';
import { formatTimeMs } from '../ui/HudManager';

export type RacePhase = 'IDLE' | 'COUNTDOWN' | 'RACING' | 'FINISHED';

export interface CarContactEvent {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  intensity: number;
  playerInvolved: boolean;
  otherName: string | null;
}

export interface PlayerAwareness {
  slipstream: boolean;
  blindLeft: boolean;
  blindRight: boolean;
}

interface Runner {
  id: string;
  name: string;
  isPlayer: boolean;
  config: CarConfig;
  paint: string;
  physics: VehiclePhysics;
  mesh: CarMesh;
  bot: BotDriver | null;
  lap: number;
  lapTimes: number[];
  lapStart: number;
  sessionBestLapMs: number;
  nextSector: number;
  lastProgress: number;
  finished: boolean;
  finishTime: number;
  topSpeed: number;
  padCooldowns: number[];
  stuckTimer: number;
}

export interface RaceManagerOptions {
  scene: THREE.Scene;
  trackView: TrackView;
  mode: GameMode;
  playerPhysics: VehiclePhysics;
  playerMesh: CarMesh;
  playerConfig: CarConfig;
  playerPaint: string;
  hud: HudManager;
  audio: SynthAudio;
  save: SaveManager;
  onFinish: (result: RaceResult) => void;
  onPhaseChange?: (phase: RacePhase) => void;
  onPlayerBoostPad?: () => void;
  onCarCollision?: (event: CarContactEvent) => void;
  ghostEnabled?: boolean;
}

const SECTORS = [0.25, 0.5, 0.75];

export class RaceManager {
  readonly mode: GameMode;
  readonly trackView: TrackView;
  readonly player: Runner;

  phase: RacePhase = 'IDLE';
  elapsed = 0;
  hudBestLapMs: number | null = null;
  sessionBestLapMs: number | null = null;

  private readonly trackPath: TrackPath;
  private readonly scene: THREE.Scene;
  private readonly hud: HudManager;
  private readonly audio: SynthAudio;
  private readonly save: SaveManager;
  private readonly onFinish: (result: RaceResult) => void;
  private readonly onPhaseChange?: (phase: RacePhase) => void;
  private readonly onPlayerBoostPad?: () => void;
  private readonly onCarCollision?: (event: CarContactEvent) => void;
  private readonly totalLaps: number;
  private readonly minLapMs: number;

  private readonly runners: Runner[] = [];
  private readonly bots: Runner[] = [];
  private ghost: GhostRecorder | null = null;
  private ghostEnabled = true;
  private recordAtStart: BestLapRecord | null = null;

  private countdownRemaining = 0;
  private countdownShown = 4;
  private standingsTimer = 0;
  private wrongWayTimer = 0;
  private wrongWayCooldown = 0;
  private collisionCooldown = 0;
  private awareness: PlayerAwareness = {
    slipstream: false,
    blindLeft: false,
    blindRight: false,
  };
  private disposed = false;

  constructor(options: RaceManagerOptions) {
    this.mode = options.mode;
    this.trackView = options.trackView;
    this.trackPath = options.trackView.path;
    this.scene = options.scene;
    this.hud = options.hud;
    this.audio = options.audio;
    this.save = options.save;
    this.onFinish = options.onFinish;
    this.onPhaseChange = options.onPhaseChange;
    this.onPlayerBoostPad = options.onPlayerBoostPad;
    this.onCarCollision = options.onCarCollision;
    this.ghostEnabled = options.ghostEnabled ?? true;
    this.totalLaps = options.trackView.config.laps;
    // Sanity guard: no car can average 432 km/h (120 m/s) around a lap.
    this.minLapMs = (this.trackPath.length / 120) * 1000;

    this.player = {
      id: 'player',
      name: 'YOU',
      isPlayer: true,
      config: options.playerConfig,
      paint: options.playerPaint,
      physics: options.playerPhysics,
      mesh: options.playerMesh,
      bot: null,
      lap: 1,
      lapTimes: [],
      lapStart: 0,
      sessionBestLapMs: Infinity,
      nextSector: 0,
      lastProgress: 0,
      finished: false,
      finishTime: 0,
      topSpeed: 0,
      padCooldowns: [],
      stuckTimer: 0,
    };
    this.runners.push(this.player);

    if (this.mode === 'AI_RACE') {
      this.createBots();
    } else {
      this.ghost = new GhostRecorder(this.trackPath, options.playerConfig);
      this.ghost.setEnabled(this.ghostEnabled);
      this.scene.add(this.ghost.body);
    }

    this.hud.configure(this.trackView, this.mode);
  }

  private createBots(): void {
    const halfWidth = this.trackPath.halfWidth;
    const lateral = Math.min(5, halfWidth - 3);
    const grid: { progress: number; lateral: number }[] = [
      { progress: 0.004, lateral: lateral },
      { progress: 0.0065, lateral: -lateral },
      { progress: 0.0065, lateral: lateral },
      { progress: 0.009, lateral: -lateral },
      { progress: 0.009, lateral: lateral },
    ];
    for (let i = 0; i < BOT_PROFILES.length; i++) {
      const profile = BOT_PROFILES[i]!;
      const botDriver = new BotDriver(profile, i);
      const mesh = new CarMesh(botDriver.config, { detail: 'simple' });
      const physics = new VehiclePhysics(this.trackPath, botDriver.config);
      this.scene.add(mesh.group, mesh.effectsRoot);
      const runner: Runner = {
        id: botDriver.config.id,
        name: profile.name,
        isPlayer: false,
        config: botDriver.config,
        paint: profile.paint,
        physics,
        mesh,
        bot: botDriver,
        lap: 1,
        lapTimes: [],
        lapStart: 0,
        sessionBestLapMs: Infinity,
        nextSector: 0,
        lastProgress: grid[i]?.progress ?? 0.004,
        finished: false,
        finishTime: 0,
        topSpeed: 0,
        padCooldowns: [],
        stuckTimer: 0,
      };
      this.bots.push(runner);
      this.runners.push(runner);
    }
    this.botGrid = grid;
  }

  private botGrid: { progress: number; lateral: number }[] = [];

  start(): void {
    if (this.disposed) return;
    this.phase = 'COUNTDOWN';
    this.elapsed = 0;
    this.sessionBestLapMs = null;
    this.countdownRemaining = 3;
    this.countdownShown = 3;
    this.standingsTimer = 0;
    this.wrongWayTimer = 0;
    this.wrongWayCooldown = 0;
    this.recordAtStart = this.mode === 'TIME_TRIAL' ? this.save.getBestLap(this.trackView.config.id) : null;
    this.hudBestLapMs =
      this.mode === 'TIME_TRIAL' ? (this.recordAtStart?.timeMs ?? null) : null;
    this.hud.setBestLap(this.hudBestLapMs);

    for (const runner of this.runners) {
      this.resetRunner(runner);
    }
    this.player.physics.finished = false;
    this.player.mesh.resetEffects();
    for (const bot of this.bots) bot.mesh.resetEffects();
    this.ghost?.setEnabled(this.ghostEnabled);
    this.ghost?.loadRecord(this.recordAtStart);
    this.ghost?.hide();
    this.awareness = { slipstream: false, blindLeft: false, blindRight: false };
    this.player.physics.setSlipstream(false);

    this.hud.setStandings(this.getStandings());
    this.hud.showMessage('3', 850);
    this.audio.playCountdown(false);
    this.onPhaseChange?.('COUNTDOWN');
  }

  private resetRunner(runner: Runner): void {
    const isPlayer = runner.isPlayer;
    const startProgress = isPlayer
      ? this.mode === 'AI_RACE'
        ? 0.004
        : 0.004
      : (this.botGrid[this.bots.indexOf(runner)]?.progress ?? 0.004);
    const startLateral = isPlayer
      ? this.mode === 'AI_RACE'
        ? -Math.min(5, this.trackPath.halfWidth - 3)
        : 0
      : (this.botGrid[this.bots.indexOf(runner)]?.lateral ?? 0);

    runner.physics.reset(startProgress, startLateral);
    runner.physics.finished = false;
    runner.lap = 1;
    runner.lapTimes = [];
    runner.lapStart = 0;
    runner.sessionBestLapMs = Infinity;
    runner.nextSector = 0;
    runner.lastProgress = startProgress;
    runner.finished = false;
    runner.finishTime = 0;
    runner.topSpeed = 0;
    runner.stuckTimer = 0;
    runner.padCooldowns = new Array(this.trackView.boostPads.length).fill(-100);
    runner.bot?.reset(startLateral);
    runner.mesh.group.visible = true;
    runner.mesh.setTransform(runner.physics.position, runner.physics.heading, runner.physics.pitch);
  }

  private resetForGo(): void {
    for (const runner of this.runners) {
      runner.lapStart = 0;
      runner.lastProgress = runner.physics.splineProgress;
    }
    this.elapsed = 0;
    this.phase = 'RACING';
    if (this.ghost && this.player) {
      this.ghost.beginLap(this.player.physics.position, this.player.physics.heading);
    }
    this.audio.playCountdown(true);
    this.hud.showMessage('GO!', 900);
    this.hud.setStandings(this.getStandings());
    this.onPhaseChange?.('RACING');
  }

  update(dt: number, playerInput: DriveInput): void {
    if (this.disposed) return;
    if (this.phase === 'COUNTDOWN') {
      this.countdownRemaining -= dt;
      if (this.countdownRemaining <= 2 && this.countdownShown === 3) {
        this.countdownShown = 2;
        this.hud.showMessage('2', 850);
        this.audio.playCountdown(false);
      } else if (this.countdownRemaining <= 1 && this.countdownShown === 2) {
        this.countdownShown = 1;
        this.hud.showMessage('1', 850);
        this.audio.playCountdown(false);
      }
      if (this.countdownRemaining <= 0) {
        this.resetForGo();
      }
      return;
    }
    if (this.phase !== 'RACING') return;

    this.elapsed += dt;
    this.collisionCooldown = Math.max(0, this.collisionCooldown - dt);

    // Slipstream is evaluated against the previous frame's rivals, then fed
    // into the player's physics before the next integration step.
    this.player.physics.setSlipstream(this.computeSlipstream());
    this.updateRunner(this.player, dt, playerInput, true);
    if (this.phase !== 'RACING') return;

    const sensors = this.buildSensors();
    for (const bot of this.bots) {
      if (this.phase !== 'RACING') break;
      if (!bot.bot) continue;
      const input = bot.bot.getInput(dt, this.trackPath, this.botState(bot), sensors);
      this.updateRunner(bot, dt, input, false);
    }

    this.resolveCarCollisions();
    this.awareness = this.computeAwareness();

    if (this.ghost && this.phase === 'RACING') {
      const lapElapsedMs = Math.max(0, (this.elapsed - this.player.lapStart) * 1000);
      this.ghost.update(dt, lapElapsedMs);
    }

    this.standingsTimer -= dt;
    if (this.standingsTimer <= 0) {
      this.standingsTimer = 0.25;
      this.hud.setStandings(this.getStandings());
    }
    this.updateWrongWay(dt);
  }

  private updateRunner(runner: Runner, dt: number, input: DriveInput, isPlayer: boolean): void {
    runner.physics.update(dt, input);
    this.checkBoostPads(runner);
    runner.topSpeed = Math.max(runner.topSpeed, runner.physics.speedKmh);

    if (isPlayer && this.ghost && !runner.finished) {
      const lapElapsedMs = Math.max(0, (this.elapsed - runner.lapStart) * 1000);
      this.ghost.record(dt, lapElapsedMs, runner.physics.position, runner.physics.heading);
    }

    if (!runner.finished) {
      this.updateProgress(runner);
    }

    if (!isPlayer && !runner.finished) {
      if (runner.physics.speedKmh < 2) runner.stuckTimer += dt;
      else runner.stuckTimer = 0;
      if (runner.stuckTimer > 4.5) {
        runner.physics.respawn();
        runner.stuckTimer = 0;
        runner.nextSector = 0;
      }
    }
  }

  /**
   * Slipstream: stay within 15 m of a rival directly ahead, with a compatible
   * heading. VehiclePhysics applies the +12% acceleration/top-speed bonus.
   */
  private computeSlipstream(): boolean {
    if (this.mode !== 'AI_RACE' || this.player.finished) return false;
    const physics = this.player.physics;
    if (physics.motionSpeed < 8) return false;
    const forwardX = Math.sin(physics.heading);
    const forwardZ = Math.cos(physics.heading);
    const rightX = Math.cos(physics.heading);
    const rightZ = -Math.sin(physics.heading);

    for (const bot of this.bots) {
      if (bot.finished) continue;
      const dx = bot.physics.position.x - physics.position.x;
      const dz = bot.physics.position.z - physics.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance < 2.2 || distance > 15) continue;
      if (Math.abs(bot.physics.position.y - physics.position.y) > 2.2) continue;
      const ahead = dx * forwardX + dz * forwardZ;
      const lateral = Math.abs(dx * rightX + dz * rightZ);
      if (ahead <= 0 || ahead > 15 || lateral > 2.8) continue;
      const botFwdX = Math.sin(bot.physics.heading);
      const botFwdZ = Math.cos(bot.physics.heading);
      if (botFwdX * forwardX + botFwdZ * forwardZ < 0.78) continue;
      return true;
    }
    return false;
  }

  /** Blind-spot arrows operate independently of the forward slipstream scan. */
  private computeAwareness(): PlayerAwareness {
    let blindLeft = false;
    let blindRight = false;
    if (this.mode === 'AI_RACE' && !this.player.finished) {
      const physics = this.player.physics;
      const forwardX = Math.sin(physics.heading);
      const forwardZ = Math.cos(physics.heading);
      const rightX = Math.cos(physics.heading);
      const rightZ = -Math.sin(physics.heading);
      for (const bot of this.bots) {
        if (bot.finished) continue;
        const dx = bot.physics.position.x - physics.position.x;
        const dz = bot.physics.position.z - physics.position.z;
        const distance = Math.hypot(dx, dz);
        if (distance > 8 || distance < 1.1) continue;
        if (Math.abs(bot.physics.position.y - physics.position.y) > 2.2) continue;
        const ahead = dx * forwardX + dz * forwardZ;
        if (ahead > 1.8) continue;
        const side = dx * rightX + dz * rightZ;
        if (Math.abs(side) < 0.85) continue;
        // Physics uses the UP x tangent axis (the car's left-hand side);
        // positive lateral therefore corresponds to the screen-left arrow.
        if (side < 0) blindRight = true;
        else blindLeft = true;
      }
    }
    return {
      slipstream: this.player.physics.isSlipstreaming,
      blindLeft,
      blindRight,
    };
  }

  getPlayerAwareness(): PlayerAwareness {
    return this.awareness;
  }

  setGhostEnabled(enabled: boolean): void {
    this.ghostEnabled = enabled;
    this.ghost?.setEnabled(enabled);
  }

  get isGhostEnabled(): boolean {
    return this.ghostEnabled;
  }

  /**
   * Two-circle capsule collision for every pair of racers. Positional
   * separation runs every step; momentum transfer uses a restitution impulse
   * along the contact normal so rear-ending a rival shoves them forward while
   * side contact transfers lateral momentum.
   */
  private resolveCarCollisions(): void {
    const runners = this.runners;
    for (let i = 0; i < runners.length; i++) {
      const a = runners[i]!;
      for (let j = i + 1; j < runners.length; j++) {
        const b = runners[j]!;
        if (a.finished || b.finished) continue;
        if (Math.abs(a.physics.position.y - b.physics.position.y) > 2.2) continue;
        const halfA = a.physics.collisionHalfLength;
        const halfB = b.physics.collisionHalfLength;
        const dxCenters = b.physics.position.x - a.physics.position.x;
        const dzCenters = b.physics.position.z - a.physics.position.z;
        if (dxCenters * dxCenters + dzCenters * dzCenters > 8 * 8) continue;

        const afx = Math.sin(a.physics.heading);
        const afz = Math.cos(a.physics.heading);
        const bfx = Math.sin(b.physics.heading);
        const bfz = Math.cos(b.physics.heading);
        let bestDistSq = Infinity;
        let nx = 0;
        let nz = 0;
        let pointX = 0;
        let pointZ = 0;
        for (const ao of [-1, 1]) {
          const ax = a.physics.position.x + afx * halfA * ao;
          const az = a.physics.position.z + afz * halfA * ao;
          for (const bo of [-1, 1]) {
            const bx = b.physics.position.x + bfx * halfB * bo;
            const bz = b.physics.position.z + bfz * halfB * bo;
            const dx = bx - ax;
            const dz = bz - az;
            const d = dx * dx + dz * dz;
            if (d < bestDistSq) {
              bestDistSq = d;
              const length = Math.max(0.0001, Math.sqrt(d));
              nx = dx / length;
              nz = dz / length;
              pointX = (ax + bx) * 0.5;
              pointZ = (az + bz) * 0.5;
            }
          }
        }

        const sum = a.physics.collisionRadius + b.physics.collisionRadius;
        if (bestDistSq >= sum * sum) continue;
        let distance = Math.sqrt(bestDistSq);
        // Deep/identical overlap: fall back to the centre-to-centre axis.
        if (distance < 0.05) {
          distance = 0.05;
          const length = Math.max(0.0001, Math.hypot(dxCenters, dzCenters));
          nx = dxCenters / length;
          nz = dzCenters / length;
          pointX = (a.physics.position.x + b.physics.position.x) * 0.5;
          pointZ = (a.physics.position.z + b.physics.position.z) * 0.5;
        }
        const overlap = sum - distance;
        a.physics.nudge(-nx * overlap * 0.5, -nz * overlap * 0.5);
        b.physics.nudge(nx * overlap * 0.5, nz * overlap * 0.5);

        const relX = b.physics.velocity.x - a.physics.velocity.x;
        const relZ = b.physics.velocity.y - a.physics.velocity.y;
        const normalVelocity = relX * nx + relZ * nz;
        let intensity = THREE.MathUtils.clamp(
          Math.abs(normalVelocity) / 11 + overlap * 0.25,
          0.12,
          1,
        );
        if (normalVelocity < -0.4) {
          const restitution = 0.36;
          const impulse = (-(1 + restitution) * normalVelocity) / 2;
          // Arcade collision assist: when the player is the trailing car in a
          // rear-end shunt, keep most of the player's momentum while the front
          // car still receives the full push. Side impacts stay physical.
          const aForwardDot = nx * Math.sin(a.physics.heading) + nz * Math.cos(a.physics.heading);
          const bForwardDot = nx * Math.sin(b.physics.heading) + nz * Math.cos(b.physics.heading);
          const playerIsRear =
            (a.isPlayer && aForwardDot > 0.5) ||
            (b.isPlayer && bForwardDot < -0.5);
          const playerImpulseScale = playerIsRear ? 0.35 : 1;
          a.physics.applyImpulse(
            -nx * impulse * (a.isPlayer ? playerImpulseScale : 1),
            -nz * impulse * (a.isPlayer ? playerImpulseScale : 1),
          );
          b.physics.applyImpulse(
            nx * impulse * (b.isPlayer ? playerImpulseScale : 1),
            nz * impulse * (b.isPlayer ? playerImpulseScale : 1),
          );
          intensity = THREE.MathUtils.clamp(intensity + 0.12, 0.12, 1);
        }
        a.physics.settleOnTrack();
        b.physics.settleOnTrack();

        if (this.onCarCollision && this.collisionCooldown <= 0 && intensity > 0.2) {
          this.collisionCooldown = 0.12;
          const playerInvolved = a.isPlayer || b.isPlayer;
          this.onCarCollision({
            point: new THREE.Vector3(
              pointX,
              Math.max(a.physics.position.y, b.physics.position.y) + 0.55,
              pointZ,
            ),
            normal: new THREE.Vector3(nx, 0, nz),
            intensity,
            playerInvolved,
            otherName: playerInvolved ? (a.isPlayer ? b.name : a.name) : null,
          });
        }
      }
    }
  }

  private checkBoostPads(runner: Runner): void {
    const pads = this.trackView.boostPads;
    for (let i = 0; i < pads.length; i++) {
      if (this.elapsed - (runner.padCooldowns[i] ?? -100) < 2.2) continue;
      const pad = pads[i]!;
      const dx = runner.physics.position.x - pad.position.x;
      const dz = runner.physics.position.z - pad.position.z;
      const lateral = dx * pad.right.x + dz * pad.right.z;
      const along = dx * pad.tangent.x + dz * pad.tangent.z;
      if (Math.abs(lateral) > this.trackView.config.roadWidth * 0.34) continue;
      if (Math.abs(along) > 4.5) continue;
      // Do not trigger a pad from the other deck of the Suzuka overpass.
      if (Math.abs(runner.physics.position.y - pad.position.y) > 2.3) continue;
      runner.padCooldowns[i] = this.elapsed;
      runner.physics.applyBoostPad();
      if (runner.isPlayer) {
        this.audio.playBoostPad();
        this.hud.showToast('加速带 · 氮气 +14 // BOOST PAD');
        this.onPlayerBoostPad?.();
      }
      break;
    }
  }

  private updateProgress(runner: Runner): void {
    const prev = runner.lastProgress;
    const cur = runner.physics.splineProgress;

    const forwardWrap = prev > 0.8 && cur < 0.2;
    // Reversing over the start line invalidates the current lap.
    if (prev < 0.2 && cur > 0.8) {
      runner.nextSector = 0;
    } else if (prev > cur && !forwardWrap) {
      // Genuine backwards movement (not a finish-line wrap) invalidates any
      // checkpoint that was passed in the opposite direction.
      for (let i = 0; i < SECTORS.length; i++) {
        if (prev >= SECTORS[i]! && cur < SECTORS[i]! && runner.nextSector > i) {
          runner.nextSector = i;
        }
      }
    }

    for (let i = 0; i < SECTORS.length; i++) {
      if (runner.nextSector === i && crossedForward(prev, cur, SECTORS[i]!)) {
        runner.nextSector = i + 1;
      }
    }

    if (crossedForward(prev, cur, 0)) {
      if (runner.nextSector >= SECTORS.length) {
        this.completeLap(runner);
      } else {
        runner.nextSector = 0;
      }
    }
    runner.lastProgress = runner.physics.splineProgress;
  }

  private completeLap(runner: Runner): void {
    const lapMs = Math.max(1, (this.elapsed - runner.lapStart) * 1000);
    if (lapMs < this.minLapMs) {
      // Physically impossible lap (e.g. a projection glitch): ignore it and
      // require the sector sequence again from the start line.
      runner.nextSector = 0;
      runner.lapStart = this.elapsed;
      return;
    }
    runner.lapTimes.push(lapMs);
    runner.sessionBestLapMs = Math.min(runner.sessionBestLapMs, lapMs);
    runner.lapStart = this.elapsed;
    runner.nextSector = 0;

    if (runner.isPlayer) {
      this.sessionBestLapMs = Math.min(this.sessionBestLapMs ?? Infinity, lapMs);
      if (this.mode === 'TIME_TRIAL') {
        const frames = this.ghost
          ? this.ghost.completeLap(lapMs, runner.physics.position, runner.physics.heading)
          : [];
        if (frames.length >= 2 && this.save.recordLap(this.trackView.config.id, lapMs, frames)) {
          this.hudBestLapMs = lapMs;
          this.hud.setBestLap(lapMs);
          this.hud.showToast(`新纪录 // NEW RECORD · ${formatTimeMs(lapMs)}`, 1800);
          this.ghost?.setBest(frames);
        } else {
          this.hudBestLapMs = this.save.getBestLap(this.trackView.config.id)?.timeMs ?? lapMs;
          this.hud.setBestLap(this.hudBestLapMs);
        }
      } else {
        this.hudBestLapMs = this.sessionBestLapMs;
        this.hud.setBestLap(this.hudBestLapMs);
      }
    }

    if (runner.lap >= this.totalLaps) {
      runner.finished = true;
      runner.finishTime = this.elapsed;
      if (runner.isPlayer) {
        this.finishRace();
      }
      return;
    }

    runner.lap++;
    if (runner.isPlayer) {
      const nextLap = runner.lap;
      const message =
        nextLap === this.totalLaps
          ? '最后一圈 // FINAL LAP'
          : `第 ${nextLap} 圈 // LAP ${nextLap}/${this.totalLaps}`;
      this.hud.showMessage(message, 900, 'small');
      this.ghost?.beginLap(runner.physics.position, runner.physics.heading);
    }
  }

  private finishRace(): void {
    if (this.phase === 'FINISHED') return;
    this.phase = 'FINISHED';
    this.player.physics.finished = true;
    this.ghost?.hide();

    const standings = this.getStandings();
    const playerStanding = standings.find((entry) => entry.isPlayer);
    const position = playerStanding?.position ?? 1;
    const totalRacers = this.runners.length;
    const sessionBest = this.player.lapTimes.length
      ? Math.min(...this.player.lapTimes)
      : 0;
    const isNewBest =
      this.mode === 'TIME_TRIAL' &&
      sessionBest > 0 &&
      (!this.recordAtStart || sessionBest < this.recordAtStart.timeMs);

    let coins: number;
    if (this.mode === 'TIME_TRIAL') {
      coins = 120 + 40 * this.totalLaps + (isNewBest ? 100 : 0);
    } else {
      const placeRewards = [450, 320, 240, 180, 140, 100];
      coins = (placeRewards[Math.min(position - 1, placeRewards.length - 1)] ?? 100) + 25 * this.totalLaps;
    }

    this.save.addCoins(coins);
    this.hud.setStandings(standings);
    this.hud.setBestLap(this.hudBestLapMs);
    this.hud.showMessage('完成 // FINISH', 1200, 'small');

    const result: RaceResult = {
      mode: this.mode,
      trackId: this.trackView.config.id,
      trackName: this.trackView.config.name,
      carId: this.player.config.id,
      carName: this.player.config.name,
      position,
      totalRacers,
      totalTimeMs: this.player.finishTime * 1000,
      bestLapMs: sessionBest,
      lapTimes: this.player.lapTimes.slice(),
      laps: this.totalLaps,
      topSpeedKmh: this.player.topSpeed,
      coinsEarned: coins,
      isNewBestLap: isNewBest,
    };
    this.audio.playFinish();
    this.onFinish(result);
  }

  private buildSensors(): BotSensor[] {
    return this.runners.map((runner) => ({
      name: runner.name,
      progress: runner.physics.splineProgress,
      lateral: runner.physics.trackLateral,
      speed: runner.physics.speed,
      lap: runner.lap,
    }));
  }

  private botState(runner: Runner): {
    x: number;
    z: number;
    heading: number;
    speed: number;
    progress: number;
    lateral: number;
    nitro: number;
    lap: number;
  } {
    return {
      x: runner.physics.position.x,
      z: runner.physics.position.z,
      heading: runner.physics.heading,
      speed: runner.physics.speed,
      progress: runner.physics.splineProgress,
      lateral: runner.physics.trackLateral,
      nitro: runner.physics.nitro,
      lap: runner.lap,
    };
  }

  private updateWrongWay(dt: number): void {
    const player = this.player;
    if (player.finished) return;
    const velocity = player.physics.velocity;
    const speed = velocity.length();
    const frame = this.trackPath.frameAt(player.physics.splineProgress);
    const along = velocity.x * frame.flatTangent.x + velocity.y * frame.flatTangent.z;
    const wrongWay = speed > 5 && along < -speed * 0.35;
    if (wrongWay) {
      this.wrongWayTimer += dt;
      this.wrongWayCooldown = Math.max(0, this.wrongWayCooldown - dt);
      if (this.wrongWayTimer > 0.75 && this.wrongWayCooldown <= 0) {
        this.hud.showMessage('逆行 // WRONG WAY', 1100, 'warn');
        this.wrongWayCooldown = 2;
      }
    } else {
      this.wrongWayTimer = 0;
    }
  }

  getStandings(): RaceStanding[] {
    const finished = this.runners
      .filter((runner) => runner.finished)
      .sort((a, b) => a.finishTime - b.finishTime);
    const racing = this.runners
      .filter((runner) => !runner.finished)
      .sort(
        (a, b) =>
          b.lap - 1 + b.physics.splineProgress - (a.lap - 1 + a.physics.splineProgress),
      );
    return [...finished, ...racing].map((runner, index) => ({
      id: runner.id,
      name: runner.name,
      isPlayer: runner.isPlayer,
      lap: runner.lap,
      totalProgress: runner.lap - 1 + runner.physics.splineProgress,
      position: index + 1,
      finished: runner.finished,
      finishTime: runner.finished ? runner.finishTime * 1000 : 0,
    }));
  }

  getMinimapCars(): MinimapCar[] {
    const cars: MinimapCar[] = this.runners.map((runner) => ({
      x: runner.physics.position.x,
      z: runner.physics.position.z,
      heading: runner.physics.heading,
      color: runner.paint,
      isPlayer: runner.isPlayer,
    }));
    if (this.ghost && this.ghost.body.visible) {
      cars.push({
        x: this.ghost.body.position.x,
        z: this.ghost.body.position.z,
        heading: this.ghost.body.rotation.y,
        color: '#69f7ff',
        isPlayer: false,
        isGhost: true,
      });
    }
    return cars;
  }

  updateVisuals(dt: number): void {
    for (const bot of this.bots) {
      bot.mesh.setTransform(bot.physics.position, bot.physics.heading, bot.physics.pitch);
      bot.mesh.update(dt, {
        speed: bot.physics.speed,
        steer: bot.physics.steer,
        drifting: bot.physics.isDrifting,
        nitroActive: bot.physics.isNitroActive,
        boosting: bot.physics.isBoosting,
        throttle: bot.physics.throttle,
      });
    }
  }

  get playerLap(): number {
    return this.player.lap;
  }

  get playerFinished(): boolean {
    return this.player.finished;
  }

  dispose(): void {
    this.disposed = true;
    for (const bot of this.bots) {
      this.scene.remove(bot.mesh.group);
      this.scene.remove(bot.mesh.effectsRoot);
      bot.mesh.dispose();
    }
    this.bots.length = 0;
    this.runners.length = 0;
    if (this.ghost) {
      this.scene.remove(this.ghost.body);
      this.ghost.dispose();
      this.ghost = null;
    }
    this.phase = 'IDLE';
  }
}

function crossedForward(prev: number, cur: number, target: number): boolean {
  if (target === 0) {
    // Only a genuine end-of-lap wrap counts. Tiny projection jitter around
    // the start line must not be mistaken for a finish-line crossing.
    return prev > 0.9 && cur < 0.1;
  }
  // Sectors only count when progress actually advances through them.
  // A backwards jitter (or a finish-line wrap) must never unlock checkpoints.
  return prev <= cur && prev < target && cur >= target;
}
