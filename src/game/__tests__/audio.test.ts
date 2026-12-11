/**
 * Unit tests for the procedural sound engine.
 *
 * jsdom has no Web Audio implementation, so these tests (a) verify the
 * module degrades to safe no-ops without AudioContext and (b) drive the
 * synthesis path with a minimal fake AudioContext that counts the voices
 * it schedules.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SoundFx, type SoundName } from "../audio";

/** Every sound name the game defines — used to smoke-test all branches. */
const ALL_SOUNDS: SoundName[] = [
  "shoot-arrow",
  "shoot-cannon",
  "shoot-frost",
  "kill",
  "kill-boss",
  "leak",
  "bossSpawn",
  "waveStart",
  "waveClear",
  "stageClear",
  "won",
  "lost",
  "build",
  "upgrade",
  "sell",
  "invalid",
];

// ---------------------------------------------------------------------------
// Minimal fake AudioContext — counts oscillators and noise voices.
// ---------------------------------------------------------------------------

const counters = { oscillators: 0, noiseVoices: 0, resumes: 0 };

function fakeParam(): AudioParam {
  return {
    value: 0,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  } as unknown as AudioParam;
}

class FakeAudioContext {
  state: "running" | "suspended" = "running";
  readonly currentTime = 0;
  readonly sampleRate = 44100;
  readonly destination = { connect: () => undefined };

  resume(): Promise<void> {
    counters.resumes += 1;
    this.state = "running";
    return Promise.resolve();
  }

  createGain(): GainNode {
    return { gain: fakeParam(), connect: () => undefined } as unknown as GainNode;
  }

  createOscillator(): OscillatorNode {
    counters.oscillators += 1;
    return {
      type: "sine",
      frequency: fakeParam(),
      connect: () => undefined,
      start: () => undefined,
      stop: () => undefined,
    } as unknown as OscillatorNode;
  }

  createBufferSource(): AudioBufferSourceNode {
    counters.noiseVoices += 1;
    return {
      buffer: null,
      loop: false,
      connect: () => undefined,
      start: () => undefined,
      stop: () => undefined,
    } as unknown as AudioBufferSourceNode;
  }

  createBuffer(_channels: number, length: number, _rate: number): AudioBuffer {
    return {
      getChannelData: () => new Float32Array(length),
      sampleRate: _rate,
    } as unknown as AudioBuffer;
  }

  createBiquadFilter(): BiquadFilterNode {
    return {
      type: "lowpass",
      frequency: fakeParam(),
      connect: () => undefined,
    } as unknown as BiquadFilterNode;
  }
}

/** Install the fake on window; returns the installed class. */
function installFakeAudioContext(): typeof FakeAudioContext {
  (window as unknown as Record<string, unknown>).AudioContext = FakeAudioContext;
  return FakeAudioContext;
}

beforeEach(() => {
  counters.oscillators = 0;
  counters.noiseVoices = 0;
  counters.resumes = 0;
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).AudioContext;
});

describe("sound engine without Web Audio (SSR/jsdom safety)", () => {
  it("every method is a safe no-op when AudioContext is unavailable", () => {
    const fx = new SoundFx();
    expect(fx.available).toBe(false);

    expect(() => fx.unlock()).not.toThrow();
    expect(() => fx.play("shoot-arrow")).not.toThrow();
    expect(() => fx.play("won")).not.toThrow();
    expect(() => fx.setMuted(true)).not.toThrow();
    expect(fx.isMuted()).toBe(true);
  });
});

describe("sound engine with a fake AudioContext", () => {
  it("unlock is idempotent and does not resume an already-running context", () => {
    installFakeAudioContext();
    const fx = new SoundFx();
    expect(fx.available).toBe(true);

    fx.unlock();
    fx.unlock(); // second call must not create another context or throw
    expect(counters.resumes).toBe(0); // fake starts "running": no resume needed
  });

  it("resumes a suspended context on unlock", () => {
    class SuspendedFake extends FakeAudioContext {
      override state: "running" | "suspended" = "suspended";
      override resume(): Promise<void> {
        counters.resumes += 1;
        this.state = "running";
        return Promise.resolve();
      }
    }
    (window as unknown as Record<string, unknown>).AudioContext = SuspendedFake;

    const fx = new SoundFx();
    fx.unlock();
    expect(counters.resumes).toBe(1);
  });

  it("every sound name synthesizes without throwing", () => {
    installFakeAudioContext();
    const fx = new SoundFx();
    fx.unlock();
    for (const name of ALL_SOUNDS) {
      expect(() => fx.play(name)).not.toThrow();
    }
    // Each sound schedules at least one voice.
    expect(counters.oscillators + counters.noiseVoices).toBeGreaterThan(ALL_SOUNDS.length);
  });

  it("schedule-specific voice shapes: arrow tick, wave call, victory fanfare", () => {
    installFakeAudioContext();
    const fx = new SoundFx();
    fx.unlock();

    fx.play("shoot-arrow"); // 1 oscillator + 1 noise click
    expect(counters.oscillators).toBe(1);
    expect(counters.noiseVoices).toBe(1);

    fx.play("waveStart"); // 2 oscillator tones, no noise
    expect(counters.oscillators).toBe(3);
    expect(counters.noiseVoices).toBe(1);

    fx.play("won"); // 5-note arpeggio + 1 held note = 6 oscillators
    expect(counters.oscillators).toBe(9);
  });

  it("rate-limits frequent sounds but never restricts milestone sounds", () => {
    installFakeAudioContext();
    const fx = new SoundFx();
    fx.unlock();

    fx.play("shoot-arrow");
    const afterFirst = counters.oscillators;
    fx.play("shoot-arrow"); // same tick: suppressed by the rate limit
    expect(counters.oscillators).toBe(afterFirst);

    fx.play("waveStart");
    fx.play("waveStart"); // unrestricted: both play
    expect(counters.oscillators).toBe(afterFirst + 4);
  });

  it("mute suppresses scheduling; unmute restores it", () => {
    installFakeAudioContext();
    const fx = new SoundFx();
    fx.unlock();

    fx.setMuted(true);
    fx.play("waveStart");
    fx.play("build");
    expect(counters.oscillators + counters.noiseVoices).toBe(0);

    fx.setMuted(false);
    fx.play("waveStart");
    expect(counters.oscillators).toBe(2);
  });

  it("does not schedule into a suspended context (avoids resume-burst)", () => {
    class SuspendedFake extends FakeAudioContext {
      override state: "running" | "suspended" = "suspended";
      override resume(): Promise<void> {
        counters.resumes += 1;
        return Promise.resolve(); // stays suspended
      }
    }
    (window as unknown as Record<string, unknown>).AudioContext = SuspendedFake;

    const fx = new SoundFx();
    fx.unlock();
    fx.play("waveStart");
    expect(counters.oscillators).toBe(0); // nothing queued while suspended
  });
});