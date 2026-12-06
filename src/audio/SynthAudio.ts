/**
 * All game audio is synthesised at runtime with the Web Audio API.
 * No samples, no external assets.
 */

export interface EngineAudioState {
  speed: number;
  maxSpeed: number;
  throttle: number;
  driftIntensity: number;
  nitroActive: boolean;
  boosting: boolean;
}

const MUTE_STORAGE_KEY = 'neon-velocity-muted';

export class SynthAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private tireGain: GainNode | null = null;
  private tireFilter: BiquadFilterNode | null = null;
  private nitroGain: GainNode | null = null;
  private nitroFilter: BiquadFilterNode | null = null;
  private roadGain: GainNode | null = null;
  private sirenGain: GainNode | null = null;
  private sirenActive = false;
  private noiseBuffer: AudioBuffer | null = null;
  private started = false;
  private racing = false;
  private muted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
    } catch {
      this.muted = false;
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get isStarted(): boolean {
    return this.started;
  }

  async unlock(): Promise<void> {
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.buildGraph(this.context);
      }
      if (this.context.state === 'suspended') {
        await this.context.resume();
      }
      this.started = true;
    } catch (error) {
      console.warn('Audio could not be started:', error);
    }
  }

  setRacing(active: boolean): void {
    this.racing = active;
  }

  private buildGraph(context: AudioContext): void {
    const master = context.createGain();
    master.gain.value = this.muted ? 0 : 0.55;
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 20;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.25;
    master.connect(compressor);
    compressor.connect(context.destination);
    this.master = master;

    // Noise buffer shared by tire, nitro and collision effects.
    const length = Math.floor(context.sampleRate * 2);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;

    // Engine: two detuned saws + one sub sine.
    const engineFilter = context.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 500;
    engineFilter.Q.value = 2.5;
    const engineGain = context.createGain();
    engineGain.gain.value = 0;
    engineFilter.connect(engineGain);
    engineGain.connect(master);
    this.engineFilter = engineFilter;
    this.engineGain = engineGain;

    const oscA = context.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 48;
    const gainA = context.createGain();
    gainA.gain.value = 0.38;
    oscA.connect(gainA);
    gainA.connect(engineFilter);
    oscA.start();
    this.engineOscA = oscA;

    const oscB = context.createOscillator();
    oscB.type = 'sawtooth';
    oscB.frequency.value = 52;
    oscB.detune.value = 9;
    const gainB = context.createGain();
    gainB.gain.value = 0.26;
    oscB.connect(gainB);
    gainB.connect(engineFilter);
    oscB.start();
    this.engineOscB = oscB;

    const sub = context.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = 24;
    const subGain = context.createGain();
    subGain.gain.value = 0.55;
    sub.connect(subGain);
    subGain.connect(engineFilter);
    sub.start();
    this.engineSub = sub;

    // Tire squeal noise.
    const tireFilter = context.createBiquadFilter();
    tireFilter.type = 'bandpass';
    tireFilter.frequency.value = 1800;
    tireFilter.Q.value = 1.3;
    const tireGain = context.createGain();
    tireGain.gain.value = 0;
    tireFilter.connect(tireGain);
    tireGain.connect(master);
    const tireNoise = context.createBufferSource();
    tireNoise.buffer = buffer;
    tireNoise.loop = true;
    tireNoise.connect(tireFilter);
    tireNoise.start();
    this.tireFilter = tireFilter;
    this.tireGain = tireGain;

    // Nitro whoosh noise.
    const nitroFilter = context.createBiquadFilter();
    nitroFilter.type = 'highpass';
    nitroFilter.frequency.value = 900;
    nitroFilter.Q.value = 0.8;
    const nitroGain = context.createGain();
    nitroGain.gain.value = 0;
    nitroFilter.connect(nitroGain);
    nitroGain.connect(master);
    const nitroNoise = context.createBufferSource();
    nitroNoise.buffer = buffer;
    nitroNoise.loop = true;
    nitroNoise.connect(nitroFilter);
    nitroNoise.start();
    this.nitroFilter = nitroFilter;
    this.nitroGain = nitroGain;

    // Low road rumble.
    const roadFilter = context.createBiquadFilter();
    roadFilter.type = 'lowpass';
    roadFilter.frequency.value = 240;
    const roadGain = context.createGain();
    roadGain.gain.value = 0;
    roadFilter.connect(roadGain);
    roadGain.connect(master);
    const roadNoise = context.createBufferSource();
    roadNoise.buffer = buffer;
    roadNoise.loop = true;
    roadNoise.connect(roadFilter);
    roadNoise.start();
    this.roadGain = roadGain;

    // Pursuit siren: a sawtooth wail with a low-frequency pitch LFO.
    const sirenGain = context.createGain();
    sirenGain.gain.value = 0;
    sirenGain.connect(master);
    const sirenOsc = context.createOscillator();
    sirenOsc.type = 'sawtooth';
    sirenOsc.frequency.value = 680;
    const sirenLfo = context.createOscillator();
    sirenLfo.type = 'sine';
    sirenLfo.frequency.value = 1.35;
    const sirenLfoGain = context.createGain();
    sirenLfoGain.gain.value = 210;
    sirenOsc.connect(sirenGain);
    sirenLfo.connect(sirenLfoGain);
    sirenLfoGain.connect(sirenOsc.frequency);
    sirenOsc.start();
    sirenLfo.start();
    this.sirenGain = sirenGain;
  }

  setSiren(active: boolean): void {
    if (this.sirenActive === active) return;
    this.sirenActive = active;
    if (this.context && this.sirenGain) {
      this.sirenGain.gain.setTargetAtTime(active ? 0.032 : 0, this.context.currentTime, 0.08);
    }
  }

  update(state: EngineAudioState): void {
    const context = this.context;
    if (!context || !this.started) return;
    const now = context.currentTime;
    const speedRatio = Math.max(0, Math.min(1.2, Math.abs(state.speed) / Math.max(1, state.maxSpeed)));
    const throttle = Math.max(0, Math.min(1, state.throttle));
    const engineActive = this.racing ? 1 : 0;

    const rpm = 44 + speedRatio * 118 + throttle * 16;
    this.engineOscA?.frequency.setTargetAtTime(rpm, now, 0.06);
    this.engineOscB?.frequency.setTargetAtTime(rpm * 1.011 + 1.4, now, 0.06);
    this.engineSub?.frequency.setTargetAtTime(rpm * 0.5, now, 0.07);

    const cutoff = 240 + speedRatio * 1500 + throttle * 480;
    this.engineFilter?.frequency.setTargetAtTime(cutoff, now, 0.09);
    const engineLevel = engineActive * (0.05 + throttle * 0.075 + speedRatio * 0.032);
    this.engineGain?.gain.setTargetAtTime(engineLevel, now, 0.08);

    const drift = Math.max(0, Math.min(1, state.driftIntensity));
    this.tireGain?.gain.setTargetAtTime(engineActive * drift * 0.11, now, 0.05);
    this.tireFilter?.frequency.setTargetAtTime(1350 + drift * 1050, now, 0.1);

    const nitroLevel = !engineActive ? 0 : state.nitroActive ? 0.12 : state.boosting ? 0.055 : 0;
    this.nitroGain?.gain.setTargetAtTime(nitroLevel, now, 0.08);
    this.nitroFilter?.frequency.setTargetAtTime(700 + (state.nitroActive ? 1500 : 400), now, 0.12);

    this.roadGain?.gain.setTargetAtTime(engineActive * (0.012 + speedRatio * 0.022), now, 0.12);
  }

  private noiseBurst(
    gainPeak: number,
    duration: number,
    filterType: BiquadFilterType,
    frequency: number,
  ): void {
    const context = this.context;
    if (!context || !this.noiseBuffer || !this.master) return;
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    const gain = context.createGain();
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start(now);
    source.stop(now + duration + 0.05);
  }

  playCollision(intensity: number): void {
    const context = this.context;
    if (!context || !this.master || !this.started) return;
    const strength = Math.max(0.2, Math.min(1, intensity));
    this.noiseBurst(0.32 * strength, 0.32, 'lowpass', 720);
    const now = context.currentTime;
    const osc = context.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.25);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.34 * strength, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.32);

    // Metallic body panels: inharmonic partials plus a bright noise scrape.
    for (const [frequency, level, decay] of [
      [820, 0.085, 0.22],
      [1370, 0.055, 0.16],
      [2110, 0.03, 0.1],
    ] as const) {
      const partial = context.createOscillator();
      partial.type = 'triangle';
      partial.frequency.setValueAtTime(frequency * (0.94 + Math.random() * 0.12), now);
      const partialGain = context.createGain();
      partialGain.gain.setValueAtTime(level * strength, now);
      partialGain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      partial.connect(partialGain);
      partialGain.connect(this.master);
      partial.start(now);
      partial.stop(now + decay + 0.02);
    }
    this.noiseBurst(0.09 * strength, 0.14, 'bandpass', 2600);
  }

  playBoostPad(): void {
    const context = this.context;
    if (!context || !this.master || !this.started) return;
    const now = context.currentTime;
    const osc = context.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.28);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.36);
    this.noiseBurst(0.14, 0.3, 'bandpass', 1600);
  }

  playDriftEnd(strength: number): void {
    const context = this.context;
    if (!context || !this.master || !this.started) return;
    const now = context.currentTime;
    const osc = context.createOscillator();
    osc.type = 'triangle';
    const startFrequency = 320 + strength * 180;
    osc.frequency.setValueAtTime(startFrequency, now);
    osc.frequency.exponentialRampToValueAtTime(startFrequency * 2.4, now + 0.26);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.35);
  }

  playCountdown(isGo = false): void {
    const context = this.context;
    if (!context || !this.master || !this.started) return;
    const now = context.currentTime;
    const osc = context.createOscillator();
    osc.type = 'square';
    osc.frequency.value = isGo ? 1050 : 620;
    const gain = context.createGain();
    const peak = isGo ? 0.11 : 0.07;
    const duration = isGo ? 0.5 : 0.16;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playFinish(): void {
    const context = this.context;
    if (!context || !this.master || !this.started) return;
    const now = context.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((frequency, index) => {
      const start = now + index * 0.09;
      const osc = context.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = frequency;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
      osc.connect(gain);
      gain.connect(this.master!);
      osc.start(start);
      osc.stop(start + 0.7);
    });
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.context.currentTime, 0.04);
    }
    try {
      localStorage.setItem(MUTE_STORAGE_KEY, String(this.muted));
    } catch {
      /* private mode */
    }
    return this.muted;
  }

  dispose(): void {
    if (this.context) {
      void this.context.close();
      this.context = null;
    }
  }
}
