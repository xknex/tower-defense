/**
 * Component test: GameScreen mounts without errors, the render loop runs
 * cleanly, the start flow works, and the animation loop is cleaned up on
 * unmount (no leaks).
 *
 * jsdom has no 2D canvas implementation, so getContext is stubbed with a
 * no-op proxy; requestAnimationFrame is stubbed so frames are pumped
 * deterministically inside act().
 */

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { GameScreen } from "../GameScreen";

/** No-op 2D context stub: every method is a no-op, every property settable. */
function createCtxStub(): CanvasRenderingContext2D {
  const gradient = { addColorStop: () => {} };
  const stub = new Proxy({} as Record<string, unknown>, {
    get(_target, prop) {
      if (typeof prop === "symbol") return undefined;
      if (prop === "measureText") return () => ({ width: 0 });
      // Gradient factories must return an object with addColorStop.
      if (prop === "createLinearGradient" || prop === "createRadialGradient") {
        return () => gradient;
      }
      return () => undefined;
    },
    set() {
      return true;
    },
  });
  return stub as unknown as CanvasRenderingContext2D;
}

interface RafStub {
  /** Run all currently scheduled frame callbacks with timestamp `now`. */
  pump: (now: number) => void;
  /** Number of frames currently scheduled (0 after unmount). */
  pendingCount: () => number;
}

function stubRaf(): RafStub {
  let pending: Array<FrameRequestCallback | undefined> = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    pending.push(cb);
    return pending.length;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    pending[id - 1] = undefined;
  });
  return {
    pump(now: number) {
      const cbs = pending;
      pending = [];
      for (const cb of cbs) cb?.(now);
    },
    pendingCount: () => pending.filter(Boolean).length,
  };
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLCanvasElement.prototype.getContext = vi.fn((contextId: string) =>
    contextId === "2d" ? createCtxStub() : null,
  ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GameScreen", () => {
  it("mounts without errors and shows the start overlay", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    stubRaf();

    render(<GameScreen />);

    expect(screen.getByRole("img", { name: /tower defense game board/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /start game/i })).toBeTruthy();
    expect(screen.getByText(/clear all 3 stages/i)).toBeTruthy();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("runs the game loop cleanly when frames are pumped", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const raf = stubRaf();

    render(<GameScreen />);

    // Pump several frames; the loop updates the engine, renders to the
    // (stubbed) canvas and syncs the UI snapshot inside act().
    act(() => {
      let t = performance.now();
      for (let i = 0; i < 5; i++) {
        t += 16;
        raf.pump(t);
      }
    });

    expect(errorSpy).not.toHaveBeenCalled();
    expect(raf.pendingCount()).toBe(1); // loop keeps itself scheduled
  });

  it("starts the game from the overlay button", () => {
    const raf = stubRaf();
    render(<GameScreen />);

    fireEvent.click(screen.getByRole("button", { name: /start game/i }));
    // UI state syncs on the next frame.
    act(() => {
      raf.pump(performance.now() + 16);
    });

    expect(screen.queryByRole("button", { name: /start game/i })).toBeNull();
    expect(screen.getByRole("button", { name: /start wave 1/i })).toBeTruthy();
  });

  it("cleans up the animation loop on unmount", () => {
    const raf = stubRaf();
    const { unmount } = render(<GameScreen />);

    expect(raf.pendingCount()).toBe(1); // one frame scheduled
    unmount();
    expect(raf.pendingCount()).toBe(0); // cancelled — no leaked frame
  });
});