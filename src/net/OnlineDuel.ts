import type { DataConnection, Peer as PeerInstance } from 'peerjs';

export interface DuelRaceConfig {
  trackId: string;
  weather: 'DAYLIGHT_CLEAR' | 'SUNSET_CLEAR' | 'MIDNIGHT_NEON' | 'HEAVY_RAIN';
}

export interface DuelRacerInfo {
  carId: string;
  paint: string;
}

export interface DuelRemoteState {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  steer: number;
  drifting: boolean;
  nitroActive: boolean;
  boosting: boolean;
  lap: number;
  progress: number;
  receivedAt: number;
}

export interface OnlineDuelCallbacks {
  onRoomCode: (code: string) => void;
  onPeerJoined: (info: DuelRacerInfo) => void;
  onReady: (config: DuelRaceConfig, remoteInfo: DuelRacerInfo) => void;
  onStart: (config: DuelRaceConfig) => void;
  onRemoteState: (state: DuelRemoteState) => void;
  onRemoteFinish: (timeMs: number) => void;
  onStatus: (text: string) => void;
  onError: (text: string) => void;
  onClosed: () => void;
}

const PEER_PREFIX = 'neon-velocity-duel-v3-';
const STATE_INTERVAL_MS = 33;
const PEER_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    // Public Open Relay TURN improves connectivity across restrictive VPNs
    // and mobile carrier NATs. They relay only WebRTC media, never game data
    // storage, and no account/backend is required.
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ],
} as const;

function makeRoomCode(): string {
  return String(1000 + Math.floor(Math.random() * 9000));
}

/**
 * PeerJS WebRTC direct-link for the 1v1 cross-screen mode.
 * The host owns the track/weather selection; both sides send 30 Hz vehicle
 * snapshots. No game server or external media asset is involved.
 */
export class OnlineDuel {
  private readonly callbacks: OnlineDuelCallbacks;
  private readonly config: DuelRaceConfig;
  private readonly localInfo: DuelRacerInfo;
  private peer: PeerInstance | null = null;
  private connection: DataConnection | null = null;
  private latestState: DuelRemoteState | null = null;
  private stateTimer: number | null = null;
  private started = false;
  private finished = false;
  private disposed = false;
  readonly role: 'HOST' | 'GUEST';

  constructor(
    role: 'HOST' | 'GUEST',
    config: DuelRaceConfig,
    localInfo: DuelRacerInfo,
    callbacks: OnlineDuelCallbacks,
  ) {
    this.role = role;
    this.config = config;
    this.localInfo = localInfo;
    this.callbacks = callbacks;
  }

  async createRoom(): Promise<void> {
    const { default: Peer } = await import('peerjs');
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = makeRoomCode();
      const peer = new Peer(`${PEER_PREFIX}${code}`, { debug: 0, config: PEER_CONFIG });
      this.peer = peer;
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('timeout')), 12000);
          peer.once('open', () => {
            window.clearTimeout(timer);
            resolve();
          });
          peer.once('error', (error) => {
            window.clearTimeout(timer);
            reject(error);
          });
        });
        this.callbacks.onRoomCode(code);
        this.callbacks.onStatus('房间已创建，等待另一台设备加入…');
        peer.on('connection', (connection) => this.bindConnection(connection));
        peer.on('error', (error) => {
          if (!this.disposed) this.callbacks.onError(`连接错误 // ${error.type}`);
        });
        return;
      } catch (error) {
        peer.destroy();
        this.peer = null;
        const type = String((error as { type?: string }).type ?? '');
        if (type !== 'unavailable-id' && attempt === 4) {
          this.callbacks.onError('无法创建房间，请检查网络后重试。');
          return;
        }
      }
    }
  }

  async joinRoom(code: string): Promise<void> {
    const normalized = code.replace(/\D/g, '').slice(0, 4);
    if (normalized.length !== 4) {
      this.callbacks.onError('请输入 4 位房间码。');
      return;
    }
    const { default: Peer } = await import('peerjs');
    const peer = new Peer({ debug: 0, config: PEER_CONFIG });
    this.peer = peer;
    this.callbacks.onStatus('正在连接房间…');
    await new Promise<void>((resolve) => {
      peer.once('open', () => resolve());
      peer.once('error', () => resolve());
    });
    if (!this.peer) return;
    const connection = peer.connect(`${PEER_PREFIX}${normalized}`, { reliable: true });
    this.bindConnection(connection, true);
    peer.on('error', (error) => {
      if (!this.disposed) this.callbacks.onError(`连接错误 // ${error.type}`);
    });
  }

  begin(): void {
    if (this.role !== 'HOST' || !this.connection || !this.connection.open) {
      this.callbacks.onError('对手尚未连接。');
      return;
    }
    const startAt = Date.now() + 2200;
    this.connection.send({ type: 'start', config: this.config, startAt });
    window.setTimeout(() => this.emitStart(), Math.max(0, startAt - Date.now()));
  }

  sendState(state: DuelRemoteState): void {
    if (!this.started) return;
    this.latestState = state;
    if (this.stateTimer !== null) return;
    this.stateTimer = window.setInterval(() => {
      if (this.connection?.open && this.latestState) {
        this.connection.send({ type: 'state', state: this.latestState });
      }
    }, STATE_INTERVAL_MS);
  }

  sendFinish(timeMs: number): void {
    if (this.finished) return;
    this.finished = true;
    this.connection?.send({ type: 'finish', timeMs });
  }

  close(): void {
    this.disposed = true;
    if (this.stateTimer !== null) window.clearInterval(this.stateTimer);
    this.stateTimer = null;
    this.connection?.close();
    this.connection = null;
    this.peer?.destroy();
    this.peer = null;
    this.started = false;
  }

  private emitStart(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.callbacks.onStart(this.config);
  }

  private bindConnection(connection: DataConnection, guest = false): void {
    this.connection = connection;
    const onOpen = (): void => {
      if (guest) {
        connection.send({ type: 'hello', info: this.localInfo });
        this.callbacks.onStatus('已连接，等待房主发送赛道配置…');
      } else {
        connection.send({ type: 'welcome', config: this.config, hostInfo: this.localInfo });
        this.callbacks.onStatus('对手已加入，准备开始。');
      }
    };
    if (connection.open) onOpen();
    else connection.on('open', onOpen);
    connection.on('data', (data) => this.handleMessage(data));
    connection.on('close', () => {
      if (!this.disposed) this.callbacks.onClosed();
    });
    connection.on('error', () => {
      if (!this.disposed) this.callbacks.onError('联机连接中断。');
    });
  }

  private handleMessage(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const message = raw as Record<string, unknown>;
    switch (message.type) {
      case 'hello': {
        const info = message.info as DuelRacerInfo | undefined;
        if (info) {
          this.callbacks.onPeerJoined(info);
        }
        break;
      }
      case 'welcome': {
        const config = message.config as DuelRaceConfig | undefined;
        const hostInfo = message.hostInfo as DuelRacerInfo | undefined;
        if (config && hostInfo) {
          this.callbacks.onReady(config, hostInfo);
        }
        break;
      }
      case 'start': {
        const config = message.config as DuelRaceConfig | undefined;
        const startAt = Number(message.startAt) || Date.now();
        if (config) {
          window.setTimeout(() => this.emitStart(), Math.max(0, startAt - Date.now()));
        }
        break;
      }
      case 'state': {
        const state = message.state as DuelRemoteState | undefined;
        if (state) {
          state.receivedAt = performance.now();
          this.callbacks.onRemoteState(state);
        }
        break;
      }
      case 'finish': {
        const timeMs = Number(message.timeMs);
        if (Number.isFinite(timeMs)) this.callbacks.onRemoteFinish(timeMs);
        break;
      }
      default:
        break;
    }
  }
}
