/**
 * Procedural sound effects via the Web Audio API — no audio files, no
 * assets, no dependencies. Every sound is synthesized from oscillators and
 * one cached white-noise buffer, matching the project's "no assets" rule.
 *
 * Design:
 * - The AudioContext is created lazily and only resumed from a user gesture
 *   (`unlock()`), per browser autoplay policies.
 * - Where Web Audio is unavailable (SSR, jsdom tests) every method is a
 *   safe no-op, so importing this module can never throw.
 * - Frequent sounds (shots, kills) are rate-limited per name so dense
 *   firefights don't stack hundreds of voices.
 */

/** Every sound the game can play, keyed by name. */
export type SoundName =
  | "shoot-arrow"
  | "shoot-cannon"
  | "shoot-frost"
  | "kill"
  | "kill-boss"
  | "leak"
  | "bossSpawn"
  | "waveStart"
  | "waveClear"
  | "stageClear"
  | "won"
  | "lost"
  | "build"
  | "upgrade"
  | "sell"
  | "invalid";

// ---------------------------------------------------------------------------
// Tuning knobs — all sound design lives here.
// ---------------------------------------------------------------------------

/** Master output level (0..1). Keep modest; sounds stack during firefights. */
const MASTER_VOLUME = 0.3;

/** Minimum milliseconds between two plays of the same sound name.
 *  Names not listed here are unrestricted (rare, one-shot events). */
const RATE_LIMIT_MS: Partial<Record<SoundName, number>> = {
  "shoot-arrow": 45,
  "shoot-cannon": 90,
  "shoot-frost": 90,
  kill: 55,
  "kill-boss": 150,
  invalid: 200,
};

/** Per-sound gain trim, applied on top of the master volume. */
const SOUND_GAIN: Partial<Record<SoundName, number>> = {
  "shoot-arrow": 0.5,
  "shoot-cannon": 0.9,
  "shoot-frost": 0.55,
  kill: 0.6,
  "kill-boss": 1.0,
  leak: 0.8,
  bossSpawn: 0.8,
  waveStart: 0.7,
  waveClear: 0.7,
  stageClear: 0.8,
  won: 0.9,
  lost: 0.8,
  build: 0.7,
  upgrade: 0.6,
  sell: 0.6,
  invalid: 0.45,
};

// ---------------------------------------------------------------------------
// Synth primitives
// ---------------------------------------------------------------------------

interface ToneOpts {
  /** Start frequency in Hz. */
  freq: number;
  /** Optional end frequency for a pitch slide. */
  endFreq?: number;
  /** Duration in seconds. */
  dur: number;
  /** Oscillator waveform. */
  type: OscillatorType;
  /** Peak gain before the per-sound trim. */
  gain: number;
  /** Start offset in seconds from "now". */
  delay?: number;
}

interface NoiseOpts {
  /** Duration in seconds. */
  dur: number;
  /** Biquad filter type. */
  filter: BiquadFilterType;
  /** Filter cutoff in Hz (start value). */
  freq: number;
  /** Optional end cutoff for a filter sweep. */
  endFreq?: number;
  /** Peak gain before the per-sound trim. */
  gain: number;
  /** Start offset in seconds from "now". */
  delay?: number;
}

/**
 * Sound effects engine. One instance is exported as a singleton; the React
 * layer calls `play()` from engine events and `unlock()` from user gestures.
 */
export class SoundFx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private readonly lastPlayed = new Map<SoundName, number>();

  /** Whether Web Audio is available in this environment. */
  get available(): boolean {
    if (typeof window === "undefined") return false;
    return (
      typeof window.AudioContext === "function" ||
      typeof (window as unknown as Record<string, unknown>).webkitAudioContext === "function"
    );
  }

  /**
   * Create (once) and resume the AudioContext. Must be called from a user
   * gesture handler; browsers keep the context suspended otherwise. Safe to
   * call repeatedly. Never throws.
   */
  unlock(): void {
    try {
      if (!this.ctx) {
        if (!this.available) return;
        const Ctor =
          window.AudioContext ??
          (window as unknown as Record<string, unknown>).webkitAudioContext;
        if (typeof Ctor !== "function") return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = MASTER_VOLUME;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended") void this.ctx.resume();
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  /** Mute/unmute. Muted state also suppresses scheduling entirely. */
  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Play a sound. No-op when muted, unavailable, or rate-limited. */
  play(name: SoundName): void {
    if (this.muted) return;
    try {
      const ctx = this.ensureRunning();
      if (!ctx || !this.master) return;

      const limit = RATE_LIMIT_MS[name];
      if (limit !== undefined) {
        const now = performance.now();
        const last = this.lastPlayed.get(name) ?? -Infinity;
        if (now - last < limit) return;
        this.lastPlayed.set(name, now);
      }

      this.synthesize(ctx, name);
    } catch {
      // Sound must never break the game.
    }
  }

  /** Return a running context, or null (suspended contexts would queue stale
   *  sounds that all fire at once on resume — skip instead). */
  private ensureRunning(): AudioContext | null {
    if (!this.ctx || !this.master) return null;
    if (this.ctx.state !== "running") return null;
    return this.ctx;
  }

  /** Cached 1-second white-noise buffer, shared by every noise voice. */
  private getNoise(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuffer || this.noiseBuffer.sampleRate !== ctx.sampleRate) {
      const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    }
    return this.noiseBuffer;
  }

  // -------------------------------------------------------------------------
  // Sound definitions
  // -------------------------------------------------------------------------

  private synthesize(ctx: AudioContext, name: SoundName): void {
    const trim = SOUND_GAIN[name] ?? 0.7;

    switch (name) {
      // --- Tower shots -----------------------------------------------------
      case "shoot-arrow": {
        // Tight "tick": fast downward blip + tiny click.
        this.tone(ctx, { freq: 880, endFreq: 440, dur: 0.07, type: "square", gain: trim });
        this.noise(ctx, { dur: 0.03, filter: "highpass", freq: 4000, gain: trim * 0.5 });
        break;
      }
      case "shoot-cannon": {
        // Low "boom": falling sine thump + filtered noise blast.
        this.tone(ctx, { freq: 160, endFreq: 50, dur: 0.25, type: "sine", gain: trim });
        this.noise(ctx, { dur: 0.15, filter: "lowpass", freq: 800, gain: trim * 0.6 });
        break;
      }
      case "shoot-frost": {
        // Airy whoosh with a downward band sweep.
        this.noise(ctx, {
          dur: 0.3,
          filter: "bandpass",
          freq: 1400,
          endFreq: 400,
          gain: trim,
        });
        break;
      }

      // --- Enemy outcomes --------------------------------------------------
      case "kill": {
        // Short pop, pitch varies slightly per call for variety.
        const jitter = 0.9 + Math.random() * 0.2;
        this.tone(ctx, {
          freq: 500 * jitter,
          endFreq: 120 * jitter,
          dur: 0.12,
          type: "triangle",
          gain: trim,
        });
        this.noise(ctx, { dur: 0.05, filter: "highpass", freq: 2500, gain: trim * 0.4 });
        break;
      }
      case "kill-boss": {
        // Heavy explosion: falling saw + long noise tail.
        this.tone(ctx, { freq: 220, endFreq: 55, dur: 0.4, type: "sawtooth", gain: trim });
        this.noise(ctx, { dur: 0.35, filter: "lowpass", freq: 600, gain: trim * 0.7 });
        break;
      }
      case "leak": {
        // Descending "womp" alarm — an enemy got through.
        this.tone(ctx, { freq: 300, endFreq: 140, dur: 0.35, type: "sawtooth", gain: trim });
        break;
      }
      case "bossSpawn": {
        // Ominous low horn.
        this.tone(ctx, { freq: 98, dur: 0.5, type: "sawtooth", gain: trim * 0.8 });
        this.tone(ctx, { freq: 49, dur: 0.6, type: "sine", gain: trim * 0.6, delay: 0.05 });
        break;
      }

      // --- Wave / stage / game milestones ----------------------------------
      case "waveStart": {
        // Rising two-tone call.
        this.tone(ctx, { freq: 440, dur: 0.12, type: "triangle", gain: trim });
        this.tone(ctx, { freq: 660, dur: 0.16, type: "triangle", gain: trim, delay: 0.13 });
        break;
      }
      case "waveClear": {
        // Quick major arpeggio (C5-E5-G5).
        this.arp(ctx, [523.25, 659.25, 783.99], 0.09, trim);
        break;
      }
      case "stageClear": {
        // Longer arpeggio (C5-E5-G5-C6).
        this.arp(ctx, [523.25, 659.25, 783.99, 1046.5], 0.11, trim);
        break;
      }
      case "won": {
        // Victory fanfare (C5-E5-G5-C6-E6), held final note.
        this.arp(ctx, [523.25, 659.25, 783.99, 1046.5, 1318.5], 0.14, trim);
        this.tone(ctx, { freq: 1046.5, dur: 0.7, type: "triangle", gain: trim * 0.7, delay: 0.72 });
        break;
      }
      case "lost": {
        // Slow descending minor fall.
        this.arp(ctx, [392, 311.13, 261.63, 196], 0.22, trim, "sawtooth");
        break;
      }

      // --- Build / economy -------------------------------------------------
      case "build": {
        // Solid "thunk" with a click transient.
        this.tone(ctx, { freq: 180, endFreq: 110, dur: 0.12, type: "sine", gain: trim });
        this.noise(ctx, { dur: 0.02, filter: "highpass", freq: 3000, gain: trim * 0.5 });
        break;
      }
      case "upgrade": {
        // Bright rising blip.
        this.tone(ctx, { freq: 600, endFreq: 950, dur: 0.16, type: "square", gain: trim * 0.8 });
        break;
      }
      case "sell": {
        // Classic two-coin "cash" blip.
        this.tone(ctx, { freq: 987.77, dur: 0.07, type: "sine", gain: trim });
        this.tone(ctx, { freq: 1318.5, dur: 0.16, type: "sine", gain: trim, delay: 0.07 });
        break;
      }
      case "invalid": {
        // Short low buzz for rejected actions.
        this.tone(ctx, { freq: 110, dur: 0.12, type: "square", gain: trim });
        break;
      }
    }
  }

  /** Play a sequence of notes (arpeggio) with even spacing. */
  private arp(
    ctx: AudioContext,
    freqs: number[],
    step: number,
    gain: number,
    type: OscillatorType = "triangle",
  ): void {
    freqs.forEach((freq, i) => {
      this.tone(ctx, { freq, dur: step * 1.6, type, gain, delay: i * step });
    });
  }

  // -------------------------------------------------------------------------
  // Voice builders
  // -------------------------------------------------------------------------

  /** One oscillator voice with an attack/decay envelope and optional slide. */
  private tone(ctx: AudioContext, opts: ToneOpts): void {
    if (!this.master) return;
    const start = ctx.currentTime + (opts.delay ?? 0);
    const osc = ctx.createOscillator();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.freq, start);
    if (opts.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.endFreq), start + opts.dur);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(opts.gain, start + 0.008); // 8ms attack
    env.gain.exponentialRampToValueAtTime(0.0001, start + opts.dur); // decay

    osc.connect(env);
    env.connect(this.master);
    osc.start(start);
    osc.stop(start + opts.dur + 0.05);
  }

  /** One filtered noise voice (percussion, whooshes, blasts). */
  private noise(ctx: AudioContext, opts: NoiseOpts): void {
    if (!this.master) return;
    const start = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.getNoise(ctx);
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filter;
    filter.frequency.setValueAtTime(opts.freq, start);
    if (opts.endFreq !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(1, opts.endFreq), start + opts.dur);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(opts.gain, start + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, start + opts.dur);

    src.connect(filter);
    filter.connect(env);
    env.connect(this.master);
    src.start(start);
    src.stop(start + opts.dur + 0.05);
  }
}

/** App-wide singleton. The React layer plays it; tests may construct their own. */
export const soundFx = new SoundFx();