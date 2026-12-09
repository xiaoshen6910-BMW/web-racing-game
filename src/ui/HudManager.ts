import type {
  GameMode,
  RaceResult,
  RaceStanding,
  TrackConfig,
} from '../types/game';
import type { TrackView } from '../core/TrackBuilder';

export interface HudDashboard {
  speedKmh: number;
  maxSpeedKmh: number;
  nitro: number;
  driftCharge: number;
  isDrifting: boolean;
  isNitroActive: boolean;
  isBoosting: boolean;
  gear: string;
  lap: number;
  totalLaps: number;
  elapsedMs: number;
  bestLapMs: number | null;
  slipstream?: boolean;
  blindLeft?: boolean;
  blindRight?: boolean;
  eliminationSeconds?: number;
  eliminationWarning?: boolean;
  eliminationAlive?: number;
  driftScore?: number;
  driftCombo?: number;
  driftProgress?: number;
  driftActive?: boolean;
  pursuitHealth?: number;
  pursuitCheckpoints?: number;
  pursuitCaught?: boolean;
  pursuitPolice?: number;
}

export interface MinimapCar {
  x: number;
  z: number;
  heading: number;
  color: string;
  isPlayer: boolean;
  isGhost?: boolean;
}

export type MessageVariant = 'normal' | 'small' | 'warn';

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  const int = parseInt(value.length === 3 ? value.replace(/(.)/g, '$1$1') : value, 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

export function formatTimeMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms));
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/**
 * Owns every in-race piece of DOM: dashboard, minimap, standings,
 * messages, results panel and touch-control visibility.
 */
export class HudManager {
  onReset?: () => void;
  onRestart?: () => void;
  onBackToMenu?: () => void;
  onMuteToggle?: () => boolean;
  onPauseToggle?: () => void;
  onResume?: () => void;
  onPauseRestart?: () => void;
  onPauseMainMenu?: () => void;
  onChampNext?: () => void;
  onAutoThrottleToggle?: () => boolean;

  private readonly hud = getEl('hud');
  private readonly trackNameEl = getEl('hud-track');
  private readonly modeTagEl = getEl('hud-mode-tag');
  private readonly lapEl = getEl('hud-lap');
  private readonly lapTotalEl = getEl('hud-lap-total');
  private readonly timerEl = getEl('hud-timer');
  private readonly bestEl = getEl('hud-best');
  private readonly standingsPanel = getEl('standings-panel');
  private readonly standingsEl = getEl<HTMLOListElement>('hud-standings');
  private readonly fieldSizeEl = getEl('hud-field-size');
  private readonly speedEl = getEl('hud-speed');
  private readonly speedFill = getEl('speed-fill');
  private readonly gearEl = getEl('hud-gear');
  private readonly nitroValueEl = getEl('hud-nitro-value');
  private readonly nitroFill = getEl('nitro-fill');
  private readonly driftLabel = getEl('drift-label');
  private readonly driftValue = getEl('drift-value');
  private readonly driftFill = getEl('drift-fill');
  private readonly muteBtn = getEl<HTMLButtonElement>('btn-mute');
  private readonly resetBtn = getEl<HTMLButtonElement>('btn-reset');
  private readonly speedLines = getEl('fx-speedlines');
  private readonly touchControls = getEl('touch-controls');
  private readonly touchPauseBtn = getEl<HTMLButtonElement>('btn-touch-pause');
  private readonly touchResetBtn = getEl<HTMLButtonElement>('btn-touch-reset');
  private readonly autoThrottleBtn = getEl<HTMLButtonElement>('btn-auto-throttle');
  private readonly centerMsg = getEl('hud-center-msg');
  private readonly toastEl = getEl('hud-toast');
  private readonly slipstreamFx = getEl('slipstream-fx');
  private readonly blindLeft = getEl('blind-left');
  private readonly blindRight = getEl('blind-right');
  private readonly eliminationHud = getEl('elimination-hud');
  private readonly eliminationSecondsEl = getEl('elimination-seconds');
  private readonly eliminationAliveEl = getEl('elimination-alive');
  private readonly eliminationWarningEl = getEl('elimination-warning');
  private readonly driftHud = getEl('drift-hud');
  private readonly driftScoreEl = getEl('drift-score-value');
  private readonly driftComboRing = getEl('drift-combo-ring');
  private readonly driftComboValue = getEl('drift-combo-value');
  private readonly driftComboFill = getEl('drift-combo-fill');
  private readonly driftMedalHint = getEl('drift-medal-hint');
  private readonly pursuitHud = getEl('pursuit-hud');
  private readonly pursuitHpValue = getEl('pursuit-hp-value');
  private readonly pursuitHpFill = getEl('pursuit-hp-fill');
  private readonly pursuitCheckpointsEl = getEl('pursuit-checkpoints');
  private readonly pursuitPoliceEl = getEl('pursuit-police');

  private readonly minimap = getEl<HTMLCanvasElement>('minimap');
  private readonly minimapBase = document.createElement('canvas');
  private minimapProjection: ((x: number, z: number) => { x: number; y: number }) | null = null;
  private minimapCtx: CanvasRenderingContext2D | null = null;
  private minimapBaseCtx: CanvasRenderingContext2D | null = null;

  private readonly resultsScreen = getEl('screen-results');
  private readonly resultsKicker = getEl('results-kicker');
  private readonly resultsPlace = getEl('results-place');
  private readonly resultsSub = getEl('results-sub');
  private readonly resultsTotal = getEl('results-total');
  private readonly resultsBest = getEl('results-best');
  private readonly resultsTopSpeed = getEl('results-top-speed');
  private readonly resultsCoins = getEl('results-coins');
  private readonly resultsLaps = getEl('results-laps');
  private readonly resultsRecord = getEl('results-record');
  private readonly resultsV2 = getEl('results-v2');
  private readonly champNextBtn = getEl<HTMLButtonElement>('btn-champ-next');

  private readonly pauseScreen = getEl('pause-screen');
  private readonly splitHud = getEl('split-hud');
  private readonly splitP1Speed = getEl('split-p1-speed');
  private readonly splitP1Nitro = getEl('split-p1-nitro');
  private readonly splitP1Lap = getEl('split-p1-lap');
  private readonly splitP1Pos = getEl('split-p1-pos');
  private readonly splitP2Speed = getEl('split-p2-speed');
  private readonly splitP2Nitro = getEl('split-p2-nitro');
  private readonly splitP2Lap = getEl('split-p2-lap');
  private readonly splitP2Pos = getEl('split-p2-pos');

  private mode: GameMode = 'TIME_TRIAL';
  private track: TrackConfig;
  private messageTimer: number | null = null;
  private toastTimer: number | null = null;
  private bestLapMs: number | null = null;

  constructor(trackView: TrackView, mode: GameMode) {
    this.track = trackView.config;
    this.configure(trackView, mode);

    this.resetBtn.addEventListener('click', () => this.onReset?.());
    this.muteBtn.addEventListener('click', () => {
      const muted = this.onMuteToggle?.();
      if (typeof muted === 'boolean') this.setMute(muted);
    });
    getEl('btn-restart').addEventListener('click', () => this.onRestart?.());
    getEl('btn-back-menu').addEventListener('click', () => this.onBackToMenu?.());
    getEl('btn-pause').addEventListener('click', () => this.onPauseToggle?.());
    this.touchPauseBtn.addEventListener('click', () => this.onPauseToggle?.());
    this.touchResetBtn.addEventListener('click', () => this.onReset?.());
    this.autoThrottleBtn.addEventListener('click', () => {
      const enabled = this.onAutoThrottleToggle?.();
      if (typeof enabled === 'boolean') this.setAutoThrottle(enabled);
    });
    getEl('btn-resume').addEventListener('click', () => this.onResume?.());
    getEl('btn-pause-restart').addEventListener('click', () => this.onPauseRestart?.());
    getEl('btn-pause-menu').addEventListener('click', () => this.onPauseMainMenu?.());
    this.champNextBtn.addEventListener('click', () => this.onChampNext?.());
  }

  configure(trackView: TrackView, mode: GameMode): void {
    this.track = trackView.config;
    this.mode = mode;
    this.applyTheme(trackView.config.neonColor);
    this.trackNameEl.textContent = trackView.config.name;
    const modeLabels: Record<GameMode, string> = {
      TIME_TRIAL: '计时赛 // TIME TRIAL',
      AI_RACE: 'AI 排位 // AI RIVALS',
      ELIMINATION: '淘汰赛 // ELIMINATION',
      DRIFT_ATTACK: '漂移积分王 // DRIFT ATTACK',
      HOT_PURSUIT: '警车通缉令 // HOT PURSUIT',
      CHAMPIONSHIP: '生涯锦标赛 // CHAMPIONSHIP',
      SPLIT_SCREEN: '同屏双人 // SPLIT SCREEN',
      ONLINE_1V1: '跨屏联机 // ONLINE 1V1',
    };
    this.modeTagEl.textContent = modeLabels[mode];
    this.lapTotalEl.textContent = String(mode === 'HOT_PURSUIT' ? 3 : trackView.config.laps);
    this.standingsPanel.classList.toggle(
      'is-hidden',
      mode !== 'AI_RACE' && mode !== 'ELIMINATION' && mode !== 'CHAMPIONSHIP',
    );
    this.eliminationHud.classList.toggle('is-hidden', mode !== 'ELIMINATION');
    this.driftHud.classList.toggle('is-hidden', mode !== 'DRIFT_ATTACK');
    this.pursuitHud.classList.toggle('is-hidden', mode !== 'HOT_PURSUIT');
    if (mode === 'HOT_PURSUIT') {
      this.pursuitHud.classList.remove('is-hidden');
    }
    this.hideResults();
    this.setBestLap(this.bestLapMs);
    this.buildMinimapBase(trackView);
  }

  setBestLap(ms: number | null): void {
    this.bestLapMs = ms;
    this.bestEl.textContent = ms === null ? '--:--.---' : formatTimeMs(ms);
  }

  private applyTheme(neonColor: string): void {
    const [r, g, b] = hexToRgb(neonColor);
    document.documentElement.style.setProperty('--theme', neonColor);
    document.documentElement.style.setProperty('--theme-rgb', `${r}, ${g}, ${b}`);
  }

  setAutoThrottle(enabled: boolean): void {
    this.autoThrottleBtn.classList.toggle('is-on', enabled);
    this.autoThrottleBtn.setAttribute('aria-pressed', String(enabled));
    this.autoThrottleBtn.textContent = enabled ? '自动油门 开' : '自动油门 关';
  }

  setMute(muted: boolean): void {
    this.muteBtn.textContent = muted ? '音效关 // OFF' : '音效开 // ON';
    this.muteBtn.classList.toggle('is-muted', muted);
  }

  show(): void {
    this.hud.classList.remove('is-hidden');
    this.pauseScreen.classList.add('is-hidden');
    this.clearMessage();
    this.clearToast();
    if (document.body.classList.contains('touch-ui')) {
      this.touchControls.classList.remove('is-hidden');
    }
  }

  hide(): void {
    this.hud.classList.add('is-hidden');
    this.splitHud.classList.add('is-hidden');
    this.pauseScreen.classList.add('is-hidden');
    this.touchControls.classList.add('is-hidden');
    this.clearMessage();
  }

  showSplitHud(): void {
    this.hud.classList.add('is-hidden');
    this.splitHud.classList.remove('is-hidden');
  }

  hideSplitHud(): void {
    this.splitHud.classList.add('is-hidden');
  }

  updateSplitHud(
    p1: { speedKmh: number; nitro: number; lap: number; position: number },
    p2: { speedKmh: number; nitro: number; lap: number; position: number },
  ): void {
    this.splitP1Speed.textContent = String(Math.round(p1.speedKmh));
    this.splitP2Speed.textContent = String(Math.round(p2.speedKmh));
    this.splitP1Nitro.style.width = `${Math.max(0, Math.min(100, p1.nitro)).toFixed(1)}%`;
    this.splitP2Nitro.style.width = `${Math.max(0, Math.min(100, p2.nitro)).toFixed(1)}%`;
    this.splitP1Lap.textContent = `LAP ${p1.lap}`;
    this.splitP2Lap.textContent = `LAP ${p2.lap}`;
    this.splitP1Pos.textContent = `P${p1.position}`;
    this.splitP2Pos.textContent = `P${p2.position}`;
  }

  showPause(): void {
    this.pauseScreen.classList.remove('is-hidden');
    this.touchControls.classList.add('is-hidden');
  }

  hidePause(): void {
    this.pauseScreen.classList.add('is-hidden');
    if (
      document.body.classList.contains('touch-ui') &&
      !this.hud.classList.contains('is-hidden') &&
      this.resultsScreen.classList.contains('is-hidden')
    ) {
      this.touchControls.classList.remove('is-hidden');
    }
  }

  get isPaused(): boolean {
    return !this.pauseScreen.classList.contains('is-hidden');
  }

  update(data: HudDashboard): void {
    const kmh = Math.round(data.speedKmh);
    this.speedEl.textContent = String(kmh);
    const speedRatio = Math.min(1, kmh / Math.max(1, data.maxSpeedKmh));
    this.speedFill.style.width = `${(speedRatio * 100).toFixed(1)}%`;
    this.gearEl.textContent = data.gear;

    const nitro = Math.round(data.nitro);
    this.nitroValueEl.textContent = String(nitro);
    this.nitroFill.style.width = `${nitro}%`;
    this.nitroFill.classList.toggle('active', data.isNitroActive);

    const charge = Math.round(data.driftCharge);
    this.driftValue.textContent = `${charge}%`;
    this.driftFill.style.width = `${charge}%`;
    this.driftFill.classList.toggle('is-mid', charge >= 35 && charge < 75);
    this.driftFill.classList.toggle('is-full', charge >= 75);
    this.driftFill.classList.toggle('is-charging', data.isDrifting);
    this.driftLabel.textContent = data.isDrifting
      ? '漂移中 // DRIFTING'
      : '漂移蓄力 // DRIFT CHARGE';

    this.timerEl.textContent = formatTimeMs(data.elapsedMs);
    this.lapEl.textContent = String(data.lap);
    this.lapTotalEl.textContent = String(data.totalLaps);
    this.bestEl.textContent =
      data.bestLapMs === null ? '--:--.---' : formatTimeMs(data.bestLapMs);

    const lineStrength = Math.min(
      0.8,
      Math.max(0, (kmh - 70) / 210) +
        (data.isNitroActive ? 0.3 : 0) +
        (data.isBoosting ? 0.08 : 0),
    );
    this.speedLines.style.opacity = lineStrength.toFixed(3);

    this.slipstreamFx.classList.toggle('is-active', Boolean(data.slipstream));
    this.blindLeft.classList.toggle('is-active', Boolean(data.blindLeft));
    this.blindRight.classList.toggle('is-active', Boolean(data.blindRight));

    if (data.eliminationSeconds !== undefined) {
      this.eliminationSecondsEl.textContent = String(Math.max(0, data.eliminationSeconds));
      this.eliminationAliveEl.textContent = `${data.eliminationAlive ?? 0} 台存活`;
      this.eliminationHud.classList.toggle('is-warning', Boolean(data.eliminationWarning));
      this.eliminationWarningEl.textContent = data.eliminationWarning
        ? '末位警告 · 即将淘汰 // LAST PLACE'
        : '淘汰倒计时 // NEXT ELIMINATION';
    }

    if (data.driftScore !== undefined) {
      this.driftScoreEl.textContent = data.driftScore.toLocaleString('en-US');
      const combo = data.driftCombo ?? 1;
      const progress = Math.max(0, Math.min(1, data.driftProgress ?? 0));
      this.driftComboValue.textContent = `x${combo}`;
      this.driftComboRing.style.setProperty('--p', progress.toFixed(3));
      this.driftComboFill.style.width = `${(progress * 100).toFixed(1)}%`;
      this.driftHud.classList.toggle('is-combo', combo > 1);
      this.driftMedalHint.textContent =
        data.driftScore >= 6000
          ? '金牌达成 // GOLD'
          : data.driftScore >= 3500
            ? '银牌线：6000'
            : data.driftScore >= 1500
              ? '铜牌线：3500'
              : '金牌线：6000';
    }

    if (data.pursuitHealth !== undefined) {
      const hp = Math.max(0, Math.min(100, data.pursuitHealth));
      this.pursuitHpValue.textContent = String(Math.round(hp));
      this.pursuitHpFill.style.width = `${hp}%`;
      this.pursuitHpFill.classList.toggle('is-low', hp <= 30);
      this.pursuitCheckpointsEl.textContent = `检查点 ${data.pursuitCheckpoints ?? 0}/3`;
      this.pursuitPoliceEl.textContent = `警车 ${data.pursuitPolice ?? 0}`;
      this.pursuitHud.classList.toggle('is-caught', Boolean(data.pursuitCaught));
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Minimap                                                           */
  /* ------------------------------------------------------------------ */

  private buildMinimapBase(trackView: TrackView): void {
    const cssWidth = 280;
    const cssHeight = 190;
    const scale = 2;
    this.minimap.width = cssWidth * scale;
    this.minimap.height = cssHeight * scale;
    this.minimapBase.width = cssWidth * scale;
    this.minimapBase.height = cssHeight * scale;
    this.minimapCtx = this.minimap.getContext('2d');
    this.minimapBaseCtx = this.minimapBase.getContext('2d');
    const ctx = this.minimapBaseCtx;
    if (!ctx || !this.minimapCtx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const data = trackView.getMinimapData();
    const padding = 15;
    const spanX = Math.max(1, data.maxX - data.minX);
    const spanZ = Math.max(1, data.maxZ - data.minZ);
    const projectionScale = Math.min(
      (cssWidth - padding * 2) / spanX,
      (cssHeight - padding * 2) / spanZ,
    );
    const offsetX = (cssWidth - spanX * projectionScale) / 2;
    const offsetY = (cssHeight - spanZ * projectionScale) / 2;
    this.minimapProjection = (x, z) => ({
      x: offsetX + (x - data.minX) * projectionScale,
      y: offsetY + (z - data.minZ) * projectionScale,
    });

    const outline = () => {
      ctx.beginPath();
      data.points.forEach((point, index) => {
        const s = this.minimapProjection!(point.x, point.z);
        if (index === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
    };

    ctx.save();
    outline();
    ctx.strokeStyle = `rgba(${hexToRgb(this.track.neonColor).join(', ')}, 0.18)`;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    outline();
    ctx.strokeStyle = this.track.neonColor;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = this.track.neonColor;
    ctx.shadowBlur = 7;
    ctx.stroke();
    ctx.restore();

    // Start/finish tick.
    const startFrame = trackView.path.frameAt(0);
    const half = trackView.path.halfWidth;
    const startA = this.minimapProjection(
      startFrame.position.x - startFrame.right.x * half,
      startFrame.position.z - startFrame.right.z * half,
    );
    const startB = this.minimapProjection(
      startFrame.position.x + startFrame.right.x * half,
      startFrame.position.z + startFrame.right.z * half,
    );
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(startA.x, startA.y);
    ctx.lineTo(startB.x, startB.y);
    ctx.stroke();
    ctx.restore();

    // Boost pads.
    for (const pad of trackView.boostPads) {
      const s = this.minimapProjection(pad.position.x, pad.position.z);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#ffbe0b';
      ctx.shadowColor = '#ffbe0b';
      ctx.shadowBlur = 4;
      ctx.fillRect(-1.3, -1.3, 2.6, 2.6);
      ctx.restore();
    }
  }

  updateMinimap(cars: MinimapCar[]): void {
    const ctx = this.minimapCtx;
    if (!ctx || !this.minimapProjection) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.minimap.width, this.minimap.height);
    ctx.drawImage(this.minimapBase, 0, 0);
    ctx.setTransform(2, 0, 0, 2, 0, 0);

    const ordered = [...cars].sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer));
    for (const car of ordered) {
      const p = this.minimapProjection(car.x, car.z);
      const dx = Math.sin(car.heading);
      const dy = Math.cos(car.heading);
      const size = car.isPlayer ? 5 : 3.2;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.globalAlpha = car.isGhost ? 0.45 : 1;
      ctx.fillStyle = car.color;
      ctx.shadowColor = car.color;
      ctx.shadowBlur = car.isPlayer ? 8 : 4;
      ctx.beginPath();
      ctx.moveTo(dx * size, dy * size);
      ctx.lineTo(-dy * size * 0.65 - dx * size * 0.5, dx * size * 0.65 - dy * size * 0.5);
      ctx.lineTo(dy * size * 0.65 - dx * size * 0.5, -dx * size * 0.65 - dy * size * 0.5);
      ctx.closePath();
      ctx.fill();
      if (car.isPlayer) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Standings                                                         */
  /* ------------------------------------------------------------------ */

  setStandings(standings: RaceStanding[]): void {
    if (
      this.mode !== 'AI_RACE' &&
      this.mode !== 'ELIMINATION' &&
      this.mode !== 'CHAMPIONSHIP'
    ) {
      this.standingsPanel.classList.add('is-hidden');
      return;
    }
    this.standingsPanel.classList.remove('is-hidden');
    this.fieldSizeEl.textContent = String(standings.length);
    if (standings.length === 0) {
      this.standingsEl.innerHTML = '';
      return;
    }
    const leaderProgress = standings[0]?.totalProgress ?? 0;
    this.standingsEl.innerHTML = standings
      .map((racer) => {
        const gap = racer.eliminated
          ? 'OUT'
          : racer.finished
            ? 'FIN'
            : racer.isPlayer && racer.position === 1
              ? '—'
              : `+${Math.max(0, leaderProgress - racer.totalProgress).toFixed(2)}`;
        return `<li class="${racer.isPlayer ? 'is-player' : ''} ${racer.eliminated ? 'is-out' : ''}">
          <span class="pos">${racer.position}</span>
          <span class="name">${racer.name}</span>
          <span class="gap">${gap}</span>
        </li>`;
      })
      .join('');
  }

  /* ------------------------------------------------------------------ */
  /*  Messages                                                          */
  /* ------------------------------------------------------------------ */

  showMessage(text: string, durationMs = 1000, variant: MessageVariant = 'normal'): void {
    this.clearMessage();
    this.centerMsg.textContent = text;
    this.centerMsg.classList.toggle('small', variant === 'small');
    this.centerMsg.classList.toggle('warn', variant === 'warn');
    this.centerMsg.classList.add('show');
    this.messageTimer = window.setTimeout(() => {
      this.centerMsg.classList.remove('show');
      this.messageTimer = null;
    }, durationMs);
  }

  private clearMessage(): void {
    if (this.messageTimer !== null) {
      window.clearTimeout(this.messageTimer);
      this.messageTimer = null;
    }
    this.centerMsg.classList.remove('show');
  }

  private clearToast(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastEl.classList.remove('show');
  }

  showToast(text: string, durationMs = 1400): void {
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
      this.toastTimer = null;
    }, durationMs);
  }

  /* ------------------------------------------------------------------ */
  /*  Results                                                           */
  /* ------------------------------------------------------------------ */

  showResults(result: RaceResult, isNewRecord: boolean): void {
    const medalLabel =
      result.driftMedal === 'GOLD'
        ? '金牌 // GOLD'
        : result.driftMedal === 'SILVER'
          ? '银牌 // SILVER'
          : result.driftMedal === 'BRONZE'
            ? '铜牌 // BRONZE'
            : '完成 // COMPLETE';
    if (result.mode === 'DRIFT_ATTACK') {
      this.resultsKicker.textContent = '漂移积分结算 // DRIFT RESULTS';
      this.resultsPlace.textContent = medalLabel.split(' // ')[0]!;
    } else if (result.mode === 'ELIMINATION') {
      this.resultsKicker.textContent = result.eliminated
        ? '淘汰出局 // ELIMINATED'
        : '淘汰赛完成 // ELIMINATION COMPLETE';
      this.resultsPlace.textContent = result.eliminated ? '出局' : `P${result.position}`;
    } else if (result.mode === 'HOT_PURSUIT') {
      this.resultsKicker.textContent = result.caught
        ? '被拘捕 // BUSTED'
        : '成功逃脱 // ESCAPED';
      this.resultsPlace.textContent = result.caught ? '被捕' : '逃脱';
    } else if (result.mode === 'CHAMPIONSHIP') {
      this.resultsKicker.textContent = result.championshipComplete
        ? '赛季结算 // SEASON FINAL'
        : '锦标赛结算 // CHAMPIONSHIP';
      this.resultsPlace.textContent = result.championshipWon
        ? '冠军'
        : `P${result.position}`;
    } else {
      this.resultsKicker.textContent =
        result.mode === 'TIME_TRIAL'
          ? '计时赛完成 // TIME TRIAL COMPLETE'
          : result.position === 1
            ? '胜利 // VICTORY'
            : '比赛完成 // RACE COMPLETE';
      this.resultsPlace.textContent =
        result.mode === 'TIME_TRIAL' ? '完成' : `P${result.position}`;
    }
    this.resultsSub.textContent = `${result.trackName} · ${result.laps} 圈 // LAPS`;

    let v2Text = '';
    if (result.mode === 'DRIFT_ATTACK') {
      v2Text = `漂移积分 // SCORE ${(result.driftScore ?? 0).toLocaleString('en-US')} · ${medalLabel}`;
    } else if (result.mode === 'ELIMINATION') {
      v2Text = result.eliminated
        ? '淘汰赛 // ELIMINATION · 出局 // OUT'
        : '淘汰赛 // ELIMINATION · 存活完赛 // SURVIVED';
    } else if (result.mode === 'HOT_PURSUIT') {
      v2Text = result.caught
        ? '通缉令 // HOT PURSUIT · 被拘捕 // BUSTED'
        : '通缉令 // HOT PURSUIT · 成功逃脱 // ESCAPED';
    } else if (result.mode === 'CHAMPIONSHIP') {
      const tier =
        result.championshipTier === 'LEGEND'
          ? '传奇杯'
          : result.championshipTier === 'MASTER'
            ? '大师杯'
            : '新秀杯';
      v2Text = `${tier} · +${result.championshipPoints ?? 0} 分 · 第 ${result.championshipRound ?? 1}/3 站`;
      if (result.championshipComplete) {
        v2Text += result.championshipWon
          ? ' · 赛季冠军 // CHAMPION'
          : ' · 赛季结束 // SEASON OVER';
      }
      if (result.championshipUnlocked) {
        v2Text += ' · APEX-PROTO 已解锁';
      }
    }
    this.resultsV2.textContent = v2Text;
    this.resultsV2.classList.toggle('is-hidden', v2Text.length === 0);

    this.champNextBtn.classList.toggle('is-hidden', result.mode !== 'CHAMPIONSHIP');
    const champNextLabel = this.champNextBtn.querySelector<HTMLElement>('.btn-label');
    if (champNextLabel) {
      champNextLabel.textContent =
        result.mode === 'CHAMPIONSHIP' && result.championshipComplete
          ? '新赛季 // NEW SEASON'
          : '下一站 // NEXT ROUND';
    }
    this.resultsTotal.textContent = formatTimeMs(result.totalTimeMs);
    this.resultsBest.textContent = formatTimeMs(result.bestLapMs);
    this.resultsTopSpeed.textContent = `${Math.round(result.topSpeedKmh)} KM/H`;
    this.resultsCoins.textContent = `+${result.coinsEarned}`;
    this.resultsRecord.classList.toggle('is-hidden', !isNewRecord);

    const fastest = Math.min(...result.lapTimes);
    this.resultsLaps.innerHTML = result.lapTimes
      .map((time, index) => {
        const isFastest = time === fastest && result.lapTimes.length > 1;
        return `<div class="lap-pill ${isFastest ? 'fastest' : ''}">
          <span>第 ${index + 1} 圈 // LAP ${index + 1}</span>
          <b>${formatTimeMs(time)}</b>
        </div>`;
      })
      .join('');

    this.clearMessage();
    this.clearToast();
    this.eliminationHud.classList.add('is-hidden');
    this.driftHud.classList.add('is-hidden');
    this.pursuitHud.classList.add('is-hidden');
    this.pauseScreen.classList.add('is-hidden');
    this.resultsScreen.classList.remove('is-hidden');
    this.touchControls.classList.add('is-hidden');
    this.slipstreamFx.classList.remove('is-active');
    this.blindLeft.classList.remove('is-active');
    this.blindRight.classList.remove('is-active');
  }

  hideResults(): void {
    this.resultsScreen.classList.add('is-hidden');
  }

  dispose(): void {
    if (this.messageTimer !== null) window.clearTimeout(this.messageTimer);
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
  }
}

/** Small theme helper shared with the menu painting. */
export function applyCssTheme(color: string): void {
  const [r, g, b] = hexToRgb(color);
  document.documentElement.style.setProperty('--theme', color);
  document.documentElement.style.setProperty('--theme-rgb', `${r}, ${g}, ${b}`);
}
