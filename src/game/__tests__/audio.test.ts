import { afterEach, describe, expect, it } from "vitest";
import { createAudio } from "@/game/audio";
import { AUDIO } from "@/game/config";
import type { SoundName } from "@/game/types";

/**
 * Audio module safety tests.
 *
 * The game must never crash — or log — because Web Audio is missing, blocked,
 * or throws. These suites cover:
 *   1. Web Audio API entirely unavailable (jsdom default: no AudioContext).
 *   2. AudioContext constructor that throws (locked-down / sandboxed browsers).
 *   3. A working fake context: procedural nodes are built, muting blocks
 *      playback, volume clamps, repeat sounds throttle, dispose closes the
 *      context and is idempotent.
 *
 * Every test passes a COPY of AUDIO because createAudio mutates the settings
 * object it receives (muted/volume), and the shared config must stay pristine.
 */

const ALL_SOUND_NAMES = Object.keys(AUDIO.sounds) as SoundName[];

interface FakeCounts {
  osc: number;
  noise: number;
  buffer: number;
  gain: number;
  closed: number;
}

function makeFakeContext(): { ctx: unknown; counts: FakeCounts } {
  const counts: FakeCounts = { osc: 0, noise: 0, buffer: 0, gain: 0, closed: 0 };
  const param = () => ({
    value: 0,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
    setTargetAtTime: () => {},
  });
  const node = (extra: Record<string, unknown> = {}) => ({
    connect: () => {},
    disconnect: () => {},
    start: () => {},
    stop: () => {},
    onended: null,
    ...extra,
  });
  const ctx = {
    currentTime: 0,
    state: "running",
    sampleRate: 44100,
    destination: node(),
    resume: () => Promise.resolve(),
    close: () => {
      counts.closed += 1;
      return Promise.resolve();
    },
    createGain: () => {
      counts.gain += 1;
      return node({ gain: param() });
    },
    createOscillator: () => {
      counts.osc += 1;
      return node({ type: "sine", frequency: param() });
    },
    createBufferSource: () => {
      counts.noise += 1;
      return node({ buffer: null, playbackRate: { value: 1 } });
    },
    createBiquadFilter: () => node({ type: "lowpass", frequency: { value: 0 } }),
    createBuffer: (_channels: number, length: number) => {
      counts.buffer += 1;
      return { getChannelData: () => new Float32Array(length) };
    },
  };
  return { ctx, counts };
}

function setAudioContextCtor(value: unknown): void {
  (globalThis as Record<string, unknown>).AudioContext = value;
}

describe("audio module", () => {
  it("fails safely when the Web Audio API is unavailable", () => {
    // jsdom implements no Web Audio; make the absence explicit and restore it.
    const had = "AudioContext" in globalThis;
    const original = (globalThis as Record<string, unknown>).AudioContext;
    delete (globalThis as Record<string, unknown>).AudioContext;
    try {
      const audio = createAudio({ ...AUDIO });
      expect(() => audio.unlock()).not.toThrow();
      // Every sound must be a silent no-op without a context.
      for (const name of ALL_SOUND_NAMES) {
        expect(() => audio.play(name)).not.toThrow();
      }
      expect(() => audio.setMuted(true)).not.toThrow();
      expect(audio.isMuted()).toBe(true);
      expect(() => audio.setMuted(false)).not.toThrow();
      expect(audio.isMuted()).toBe(false);
      expect(() => audio.setVolume(0.5)).not.toThrow();
      expect(() => audio.dispose()).not.toThrow();
      expect(() => audio.dispose()).not.toThrow(); // idempotent
    } finally {
      if (had) setAudioContextCtor(original);
      else delete (globalThis as Record<string, unknown>).AudioContext;
    }
  });

  it("fails safely when the AudioContext constructor throws", () => {
    const had = "AudioContext" in globalThis;
    const original = (globalThis as Record<string, unknown>).AudioContext;
    setAudioContextCtor(
      function ThrowingAudioContext() {
        throw new Error("AudioContext blocked by policy");
      },
    );
    try {
      const audio = createAudio({ ...AUDIO });
      expect(() => audio.unlock()).not.toThrow();
      for (const name of ALL_SOUND_NAMES) {
        expect(() => audio.play(name)).not.toThrow();
      }
      expect(() => audio.dispose()).not.toThrow();
    } finally {
      if (had) setAudioContextCtor(original);
      else delete (globalThis as Record<string, unknown>).AudioContext;
    }
  });

  it("builds procedural voices against a working context", () => {
    const had = "AudioContext" in globalThis;
    const original = (globalThis as Record<string, unknown>).AudioContext;
    const fake = makeFakeContext();
    let contextsCreated = 0;
    setAudioContextCtor(
      function FakeAudioContext() {
        contextsCreated += 1;
        return fake.ctx;
      },
    );
    try {
      const audio = createAudio({ ...AUDIO });

      // unlock() is the only place a context is created; repeated calls reuse it.
      audio.unlock();
      audio.unlock();
      expect(contextsCreated).toBe(1);
      expect(fake.counts.gain).toBe(1); // master gain chain, built once

      // Tone sounds create an oscillator + envelope gain.
      audio.play("towerPlace");
      expect(fake.counts.osc).toBe(1);

      // Noise sounds build the shared noise buffer once, then a source per play.
      audio.play("enemyDeath");
      expect(fake.counts.buffer).toBe(1);
      expect(fake.counts.noise).toBe(1);

      // Muting blocks playback entirely.
      audio.setMuted(true);
      audio.play("upgrade");
      expect(fake.counts.osc).toBe(1); // nothing new

      // Unmuting resumes playback.
      audio.setMuted(false);
      audio.play("upgrade");
      expect(fake.counts.osc).toBe(2);

      // Repeat sounds inside the throttle window are dropped (fake clock is fixed).
      audio.play("towerPlace");
      expect(fake.counts.osc).toBe(2);

      // Volume clamps into [0, 1].
      const settings = { ...AUDIO };
      const volAudio = createAudio(settings);
      volAudio.setVolume(5);
      expect(settings.volume).toBe(1);
      volAudio.setVolume(-2);
      expect(settings.volume).toBe(0);

      // dispose() closes the context once and further plays are inert.
      audio.dispose();
      expect(fake.counts.closed).toBe(1);
      audio.play("stageClear");
      expect(fake.counts.osc).toBe(2); // no new voices after dispose
      audio.dispose(); // idempotent
      expect(fake.counts.closed).toBe(1);
    } finally {
      if (had) setAudioContextCtor(original);
      else delete (globalThis as Record<string, unknown>).AudioContext;
    }
  });
});