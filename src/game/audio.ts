/**
 * AUDIO — procedural sound synthesis with the Web Audio API.
 *
 * Rules:
 *  - No asset files: every cue is an oscillator sweep or a filtered noise
 *    burst built at runtime from the declarative specs in config.ts AUDIO.
 *  - Small interface: the game only sees `GameAudio`. The engine emits events;
 *    the UI layer maps events -> sound names and calls play(). Game logic has
 *    zero dependency on this implementation.
 *  - Lazy AudioContext: the context is created only inside `unlock()`, which
 *    the UI calls from a real user gesture (button click / canvas click).
 *    Browsers block audio before any gesture, so we never create a context
 *    up front.
 *  - Fail-safe: if the Web Audio API is unavailable, blocked, or throws, every
 *    method is a silent no-op. Nothing here ever crashes the game loop or
 *    logs console errors.
 *  - Leak-free: `dispose()` closes the context and clears caches; callers
 *    must invoke it on unmount.
 */

import type { AudioSettings, SoundName } from "./types";

/** The narrow contract the rest of the game depends on. */
export interface GameAudio {
  /** Call from a user gesture to create/resume the AudioContext. Safe to call
   *  repeatedly; safe to call when audio is unavailable. */
  unlock(): void;
  play(name: SoundName): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  setVolume(volume: number): void;
  /** Tear down the context and caches. Idempotent. */
  dispose(): void;
}

/**
 * Web Audio implementation. Every public method is wrapped so that a missing
 * API, a suspended context, or any browser quirk degrades to silence.
 */
export class WebAudio implements GameAudio {
  private readonly settings: AudioSettings;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private readonly lastPlayed = new Map<SoundName, number>();
  private disposed = false;

  constructor(settings: AudioSettings) {
    this.settings = settings;
  }

  unlock(): void {
    if (this.disposed) return;
    try {
      if (!this.ctx) {
        const scope = globalThis as {
          AudioContext?: unknown;
          webkitAudioContext?: unknown;
        };
        const Ctor = (scope.AudioContext ?? scope.webkitAudioContext) as
          | (new () => AudioContext)
          | undefined;
        if (typeof Ctor !== "function") return; // API unavailable -> silence
        const ctx = new Ctor();
        const master = ctx.createGain();
        master.gain.value = this.settings.muted ? 0 : this.settings.volume;
        master.connect(ctx.destination);
        this.ctx = ctx;
        this.master = master;
      }
      if (this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => {
          /* resume can reject outside a gesture; silence is fine */
        });
      }
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  play(name: SoundName): void {
    if (this.disposed || this.settings.muted) return;
    const spec = this.settings.sounds[name];
    if (!spec) return;
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== "running") return; // no gesture yet / blocked
    try {
      const now = ctx.currentTime;
      const last = this.lastPlayed.get(name) ?? -Infinity;
      if (now - last < this.settings.throttle) return; // spam throttle
      this.lastPlayed.set(name, now);

      if (spec.noise) {
        this.playNoise(ctx, name, spec.noiseCutoff ?? 1000, spec.duration, spec.gain, now);
      } else {
        this.playTone(ctx, name, spec.waveform ?? "square", spec.freqFrom, spec.freqTo, spec.duration, spec.gain, now);
      }
    } catch {
      /* any synthesis failure degrades to silence */
    }
  }

  setMuted(muted: boolean): void {
    this.settings.muted = muted;
    this.applyMasterGain();
  }

  isMuted(): boolean {
    return this.settings.muted;
  }

  setVolume(volume: number): void {
    this.settings.volume = Math.max(0, Math.min(1, volume));
    this.applyMasterGain();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lastPlayed.clear();
    this.noiseBuffer = null;
    try {
      this.master?.disconnect();
    } catch {
      /* ignore */
    }
    try {
      void this.ctx?.close();
    } catch {
      /* ignore */
    }
    this.ctx = null;
    this.master = null;
  }

  /* ---------------------------------------------------------------- */

  private applyMasterGain(): void {
    if (!this.ctx || !this.master) return;
    try {
      const target = this.settings.muted ? 0 : this.settings.volume;
      this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
    } catch {
      /* ignore */
    }
  }

  private playTone(
    ctx: AudioContext,
    name: SoundName,
    waveform: OscillatorType,
    freqFrom: number,
    freqTo: number,
    duration: number,
    gain: number,
    now: number,
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = waveform;
    osc.frequency.setValueAtTime(Math.max(1, freqFrom), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqTo), now + duration);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gain, now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(env);
    env.connect(this.master as GainNode);
    osc.start(now);
    osc.stop(now + duration + 0.05);
    osc.onended = () => {
      try {
        osc.disconnect();
        env.disconnect();
      } catch {
        /* ignore */
      }
    };
    // Keep the map entry meaningful for throttling (name is used as key).
    void name;
  }

  private playNoise(
    ctx: AudioContext,
    _name: SoundName,
    cutoff: number,
    duration: number,
    gain: number,
    now: number,
  ): void {
    if (!this.noiseBuffer) {
      // 1 second of white noise, built once and reused.
      const length = Math.floor(ctx.sampleRate);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gain, now + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(env);
    env.connect(this.master as GainNode);
    src.start(now);
    src.stop(now + duration + 0.05);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        env.disconnect();
      } catch {
        /* ignore */
      }
    };
  }
}

/**
 * Factory used by the UI layer. Passing a settings object from config.ts keeps
 * audio tunable from one place. Returns the same fail-safe contract even when
 * the platform has no Web Audio at all.
 */
export function createAudio(settings: AudioSettings): GameAudio {
  return new WebAudio(settings);
}