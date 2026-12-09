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

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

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
  private sirenOsc: OscillatorNode | null = null;
  private sirenHarmonic: OscillatorNode | null = null;
  private sirenFilter: BiquadFilterNode | null = null;
  private sirenActive = false;
  private sirenWail = true;
  private sirenModeChanged = 0;
  private sirenDistance = Infinity;
  private crowdGain: GainNode | null = null;
  private crowdSwellGain: GainNode | null = null;
  private crowdClapGain: GainNode | null = null;
  private readonly crowdFormants: BiquadFilterNode[] = [];
  private readonly crowdFormantGains: GainNode[] = [];
  private crowdMix = 0;
  private crowdSwellTarget = 0.8;
  private crowdSwellNext = 0;
  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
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

    // Pink noise bed for the stadium crowd (Paul Kellet filter).
    const pinkLength = Math.floor(context.sampleRate * 4);
    const pink = context.createBuffer(1, pinkLength, context.sampleRate);
    const pinkData = pink.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < pinkLength; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      b6 = white * 0.5362;
      pinkData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6) * 0.11;
    }
    this.pinkNoiseBuffer = pink;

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
    sirenOsc.frequency.value = 1080;
    const sirenHarmonic = context.createOscillator();
    sirenHarmonic.type = 'square';
    sirenHarmonic.frequency.value = 1620;
    const harmonicGain = context.createGain();
    harmonicGain.gain.value = 0.36;
    const sirenFilter = context.createBiquadFilter();
    sirenFilter.type = 'bandpass';
    sirenFilter.frequency.value = 1200;
    sirenFilter.Q.value = 3.5;
    sirenOsc.connect(sirenFilter);
    sirenHarmonic.connect(harmonicGain);
    harmonicGain.connect(sirenFilter);
    sirenFilter.connect(sirenGain);
    sirenOsc.start();
    sirenHarmonic.start();
    this.sirenGain = sirenGain;
    this.sirenOsc = sirenOsc;
    this.sirenHarmonic = sirenHarmonic;
    this.sirenFilter = sirenFilter;

    // Three stacked vocal formants turn pink noise into a packed grandstand.
    // 450 Hz / 950 Hz / 2400 Hz approximate an open, cheering "ah" vowel.
    const crowdGain = context.createGain();
    crowdGain.gain.value = 0;
    const crowdSwellGain = context.createGain();
    crowdSwellGain.gain.value = 0.8;
    crowdSwellGain.connect(crowdGain);
    crowdGain.connect(master);
    const crowdNoise = context.createBufferSource();
    crowdNoise.buffer = pink;
    crowdNoise.loop = true;
    const formants: Array<[number, number, number]> = [
      [450, 5.2, 0.075],
      [950, 6.2, 0.052],
      [2400, 7.6, 0.032],
    ];
    for (const [frequency, q, gainValue] of formants) {
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const formantGain = context.createGain();
      formantGain.gain.value = gainValue;
      crowdNoise.connect(filter);
      filter.connect(formantGain);
      formantGain.connect(crowdSwellGain);
      this.crowdFormants.push(filter);
      this.crowdFormantGains.push(formantGain);
    }
    crowdNoise.start();
    // Sparse hand-clap transients: short noise bursts with exponential tails
    // create an applause layer on top of the vowel formants.
    const clap = context.createBuffer(1, Math.floor(context.sampleRate * 4), context.sampleRate);
    const clapData = clap.getChannelData(0);
    let clapIndex = 0;
    while (clapIndex < clapData.length) {
      const burst = Math.max(1, Math.floor(context.sampleRate * (0.018 + Math.random() * 0.03)));
      const strength = 0.35 + Math.random() * 0.65;
      for (let i = 0; i < burst && clapIndex + i < clapData.length; i++) {
        const decay = Math.exp(-i / (burst * 0.34));
        clapData[clapIndex + i] += (Math.random() * 2 - 1) * strength * decay;
      }
      clapIndex += Math.floor(context.sampleRate * (0.035 + Math.random() * 0.11));
    }
    const clapSource = context.createBufferSource();
    clapSource.buffer = clap;
    clapSource.loop = true;
    const clapFilter = context.createBiquadFilter();
    clapFilter.type = 'bandpass';
    clapFilter.frequency.value = 2200;
    clapFilter.Q.value = 0.8;
    const clutterGain = context.createGain();
    clutterGain.gain.value = 0;
    clapSource.connect(clapFilter);
    clapFilter.connect(clutterGain);
    clutterGain.connect(crowdSwellGain);
    clapSource.start();
    this.crowdClapGain = clutterGain;

    this.crowdSwellGain = crowdSwellGain;
    this.crowdGain = crowdGain;
  }

  setCrowd(intensity: number, proximity: number): void {
    const context = this.context;
    if (!context || !this.crowdGain || !this.crowdSwellGain) return;
    const near = clamp01(proximity);
    const strength = clamp01(intensity);
    this.crowdMix = strength * near;
    const now = context.currentTime;
    // A 60 m proximity boost with a softer falloff than a plain linear ramp.
    // Three times louder than the V2 crowd bed so the stands dominate the mix.
    const level = strength * (0.054 + Math.pow(near, 0.72) * 0.495);
    this.crowdGain.gain.setTargetAtTime(level, now, 0.18);
    this.crowdClapGain?.gain.setTargetAtTime(strength * near * 0.16, now, 0.2);
    // Random crowd swells re-target every 0.6-1.7 s.
    if (now > this.crowdSwellNext) {
      this.crowdSwellNext = now + 0.6 + Math.random() * 1.1;
      this.crowdSwellTarget = 0.58 + Math.random() * 0.58;
    }
    this.crowdSwellGain.gain.setTargetAtTime(
      this.crowdSwellTarget,
      now,
      0.32,
    );
    const presence = 0.82 + near * 0.55;
    for (let i = 0; i < this.crowdFormants.length; i++) {
      const base = [0.075, 0.052, 0.032][i] ?? 0.04;
      this.crowdFormantGains[i]?.gain.setTargetAtTime(
        base * presence * (0.9 + strength * 0.25),
        now,
        0.3,
      );
      this.crowdFormants[i]?.Q.setTargetAtTime(
        [5.2, 6.2, 7.6][i] ?? 5,
        now,
        0.5,
      );
    }
  }

  setSiren(active: boolean, distance = Infinity): void {
    const context = this.context;
    this.sirenDistance = Number.isFinite(distance) ? distance : Infinity;
    if (!context || !this.sirenGain) return;
    if (this.sirenActive === active) {
      if (active) this.updateSiren(context.currentTime);
      return;
    }
    this.sirenActive = active;
    this.sirenModeChanged = context.currentTime;
    if (active) {
      this.sirenWail = this.sirenDistance > 25;
      this.updateSiren(context.currentTime);
    } else {
      this.sirenGain.gain.setTargetAtTime(0, context.currentTime, 0.07);
    }
  }

  private updateSiren(now: number): void {
    if (!this.sirenOsc || !this.sirenHarmonic || !this.sirenFilter || !this.sirenGain) return;
    const yelp = this.sirenDistance <= 25;
    if (yelp !== !this.sirenWail) {
      this.sirenWail = !yelp;
      this.sirenModeChanged = now;
    }
    let frequency: number;
    if (yelp) {
      // 3.2 sweeps per second, 720-1580 Hz, crisp and urgent.
      const phase = (now * 3.2) % 1;
      const triangle = 1 - Math.abs(phase * 2 - 1);
      frequency = 720 + triangle * 860;
    } else {
      // Asymmetric wail: 1.1 s rising, 1.8 s falling, 620-1550 Hz.
      const cycle = (now - this.sirenModeChanged) % 2.9;
      if (cycle < 1.1) {
        const t = cycle / 1.1;
        const smooth = t * t * (3 - 2 * t);
        frequency = 620 + smooth * 930;
      } else {
        const t = (cycle - 1.1) / 1.8;
        const smooth = t * t * (3 - 2 * t);
        frequency = 1550 - smooth * 930;
      }
    }
    this.sirenOsc.frequency.setTargetAtTime(frequency, now, 0.018);
    this.sirenHarmonic.frequency.setTargetAtTime(frequency * 1.5, now, 0.018);
    this.sirenFilter.frequency.setTargetAtTime(yelp ? 1420 : 1100, now, 0.05);
    this.sirenGain.gain.setTargetAtTime(yelp ? 0.17 : 0.135, now, 0.045);
  }

  update(state: EngineAudioState): void {
    const context = this.context;
    if (!context || !this.started) return;
    const now = context.currentTime;
    if (this.sirenActive) this.updateSiren(now);
    const speedRatio = Math.max(0, Math.min(1.2, Math.abs(state.speed) / Math.max(1, state.maxSpeed)));
    const throttle = Math.max(0, Math.min(1, state.throttle));
    const engineActive = this.racing ? 1 : 0;

    const rpm = 44 + speedRatio * 118 + throttle * 16;
    this.engineOscA?.frequency.setTargetAtTime(rpm, now, 0.06);
    this.engineOscB?.frequency.setTargetAtTime(rpm * 1.011 + 1.4, now, 0.06);
    this.engineSub?.frequency.setTargetAtTime(rpm * 0.5, now, 0.07);

    const cutoff = 240 + speedRatio * 1500 + throttle * 480;
    this.engineFilter?.frequency.setTargetAtTime(cutoff, now, 0.09);
    const engineDuck = 1 - this.crowdMix * 0.25;
    const engineLevel =
      engineActive * (0.05 + throttle * 0.075 + speedRatio * 0.032) * engineDuck;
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

  playVictoryCelebration(): void {
    const context = this.context;
    if (!context || !this.master || !this.started || !this.pinkNoiseBuffer) return;
    const now = context.currentTime;
    const endTime = now + 3.55;

    // The stadium erupts: 3-band formant noise with an organic swell LFO.
    const roarSource = context.createBufferSource();
    roarSource.buffer = this.pinkNoiseBuffer;
    roarSource.loop = true;
    const roarBus = context.createGain();
    roarBus.gain.setValueAtTime(0.0001, now);
    roarBus.gain.linearRampToValueAtTime(0.24, now + 0.1);
    roarBus.gain.linearRampToValueAtTime(0.18, now + 1.6);
    roarBus.gain.linearRampToValueAtTime(0.21, now + 2.4);
    roarBus.gain.exponentialRampToValueAtTime(0.0001, endTime);
    for (const [frequency, q, gainValue] of [
      [450, 5.6, 0.5],
      [950, 6.4, 0.36],
      [2400, 7.8, 0.22],
    ] as const) {
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const band = context.createGain();
      band.gain.value = gainValue;
      roarSource.connect(filter);
      filter.connect(band);
      band.connect(roarBus);
    }
    const roarLfo = context.createOscillator();
    roarLfo.type = 'sine';
    roarLfo.frequency.value = 0.55;
    const roarLfoDepth = context.createGain();
    roarLfoDepth.gain.value = 0.045;
    roarLfo.connect(roarLfoDepth);
    roarLfoDepth.connect(roarBus.gain);
    roarBus.connect(this.master);
    roarSource.start(now);
    roarSource.stop(endTime + 0.05);
    roarLfo.start(now);
    roarLfo.stop(endTime + 0.05);

    // Three firework waves: sub boom plus a low debris tail.
    const boom = (start: number, strength: number): void => {
      if (start >= endTime) return;
      const osc = context.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(68, start);
      osc.frequency.exponentialRampToValueAtTime(29, start + 0.34);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.24 * strength, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.48);
      osc.connect(gain);
      gain.connect(this.master!);
      osc.start(start);
      osc.stop(start + 0.5);

      const noise = context.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(520, start);
      filter.frequency.exponentialRampToValueAtTime(160, start + 0.55);
      const noiseGain = context.createGain();
      noiseGain.gain.setValueAtTime(0.0001, start);
      noiseGain.gain.exponentialRampToValueAtTime(0.09 * strength, start + 0.015);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.62);
      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(this.master!);
      noise.start(start);
      noise.stop(start + 0.66);
    };
    for (const [offset, strength] of [
      [0.16, 1.0],
      [0.58, 0.7],
      [0.92, 0.95],
      [1.38, 0.68],
      [1.76, 1.0],
      [2.22, 0.72],
      [2.58, 0.94],
    ] as const) {
      boom(now + offset, strength);
    }

    // Triumphant brass fanfare with a broad, bright filter sweep.
    const fanfareFilter = context.createBiquadFilter();
    fanfareFilter.type = 'lowpass';
    fanfareFilter.frequency.setValueAtTime(1900, now);
    fanfareFilter.frequency.linearRampToValueAtTime(5200, now + 0.55);
    fanfareFilter.frequency.setValueAtTime(5200, now + 1.5);
    fanfareFilter.frequency.linearRampToValueAtTime(3000, now + 3.4);
    fanfareFilter.Q.value = 0.9;
    fanfareFilter.connect(this.master);

    const brass = (
      frequency: number,
      start: number,
      duration: number,
      peak: number,
    ): void => {
      for (const detune of [-7, 7]) {
        const osc = context.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = frequency;
        osc.detune.value = detune;
        const gain = context.createGain();
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + 0.035);
        gain.gain.setValueAtTime(peak, start + duration * 0.54);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        osc.connect(gain);
        gain.connect(fanfareFilter);
        osc.start(start);
        osc.stop(start + duration + 0.03);
      }
      const sub = context.createOscillator();
      sub.type = 'triangle';
      sub.frequency.value = frequency * 0.5;
      const subGain = context.createGain();
      subGain.gain.setValueAtTime(0.0001, start);
      subGain.gain.exponentialRampToValueAtTime(peak * 0.65, start + 0.04);
      subGain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      sub.connect(subGain);
      subGain.connect(fanfareFilter);
      sub.start(start);
      sub.stop(start + duration + 0.03);
    };

    const melody: Array<[number, number, number, number]> = [
      [392.0, 0.02, 0.32, 0.05],
      [523.25, 0.34, 0.3, 0.058],
      [659.25, 0.66, 0.32, 0.062],
      [783.99, 0.98, 0.45, 0.06],
      [523.25, 1.48, 0.28, 0.052],
      [659.25, 1.78, 0.28, 0.056],
      [783.99, 2.08, 0.38, 0.06],
      [1046.5, 2.46, 0.9, 0.062],
    ];
    for (const [frequency, offset, duration, peak] of melody) {
      brass(frequency, now + offset, duration, peak);
    }
    // Sustained harmony beds under the fanfare.
    for (const [frequency, gainValue] of [
      [261.63, 0.028],
      [329.63, 0.024],
      [392.0, 0.022],
    ] as const) {
      brass(frequency, now + 0.02, 3.25, gainValue);
    }
    // Final shimmer.
    const shimmer = context.createOscillator();
    shimmer.type = 'triangle';
    shimmer.frequency.value = 2093;
    const shimmerGain = context.createGain();
    shimmerGain.gain.setValueAtTime(0.0001, now + 2.45);
    shimmerGain.gain.exponentialRampToValueAtTime(0.035, now + 2.52);
    shimmerGain.gain.exponentialRampToValueAtTime(0.0001, endTime);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(this.master);
    shimmer.start(now + 2.45);
    shimmer.stop(endTime + 0.02);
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
