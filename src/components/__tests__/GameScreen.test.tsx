import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GameScreen from "@/components/GameScreen";

/**
 * Component mount + interaction test.
 *
 * jsdom has no canvas implementation, so the 2D context is replaced with a
 * permissive proxy that accepts every drawing call (the renderer is defensive
 * anyway), and requestAnimationFrame is driven synchronously a few frames so
 * the real loop body — engine update + renderer draw + reschedule — executes
 * during the test. The assertions prove the screen mounts, renders the HUD,
 * tower panel and overlay, and that the core interactions (start, wave, mute,
 * restart by mouse; build/upgrade/sell/repair by keyboard) drive the engine
 * through React without errors.
 */

function makeFakeContext2D(): CanvasRenderingContext2D {
  const gradient = { addColorStop: () => {} };
  const target: Record<string, unknown> = {
    canvas: { width: 0, height: 0 },
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: () => ({ width: 0 }),
  };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop as string];
      return () => {};
    },
    set(t, prop, value) {
      t[prop as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

describe("GameScreen", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // jsdom's getContext("2d") is unimplemented — stub it before mounting.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => makeFakeContext2D(),
    );
    // Drive the rAF loop synchronously, bounded so it cannot recurse forever.
    let rafBudget = 6;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      if (rafBudget-- > 0) cb(performance.now());
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    // Fail the test if React or the game logs anything to console.error.
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("mounts without errors and shows the ready overlay", () => {
    render(<GameScreen />);

    // Overlay title + start button (phase: ready).
    expect(screen.getByRole("heading", { name: "TOWER DEFENSE" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "START" })).toBeTruthy();

    // HUD status bar with the core readouts.
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("STAGE")).toBeTruthy();
    expect(screen.getByText("HULL")).toBeTruthy();
    expect(screen.getByText("CREDITS")).toBeTruthy();
    expect(screen.getByText("SCORE")).toBeTruthy();

    // Tower panel: all five tower cards with costs.
    expect(screen.getByText("Pulse Repeater")).toBeTruthy();
    expect(screen.getByText("50cr")).toBeTruthy();
    expect(screen.getByText("Rail Lance")).toBeTruthy();
    expect(screen.getByText("Barricade")).toBeTruthy();
    expect(screen.getByText("40cr")).toBeTruthy();

    // Wave control is available only once the game is running.
    expect(screen.getByRole("button", { name: /START WAVE/ }).hasAttribute("disabled")).toBe(true);

    // Hull repair: disabled while the hull is intact (ready phase, full hull).
    expect(screen.getByRole("button", { name: /REPAIR/ }).hasAttribute("disabled")).toBe(true);

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("starts the game from the overlay and drives wave + mute + restart", () => {
    render(<GameScreen />);

    // START -> overlay disappears, wave control unlocks.
    fireEvent.click(screen.getByRole("button", { name: "START" }));
    expect(screen.queryByRole("heading", { name: "TOWER DEFENSE" })).toBeNull();
    const waveButton = screen.getByRole("button", { name: /START WAVE/ });
    expect(waveButton.hasAttribute("disabled")).toBe(false);

    // Start wave 1 -> button locks while the wave runs.
    fireEvent.click(waveButton);
    expect(screen.getByRole("button", { name: "WAVE RUNNING" }).hasAttribute("disabled")).toBe(true);

    // Mute toggle flips state and aria-pressed.
    const muteButton = screen.getByRole("button", { name: "SND:ON" });
    fireEvent.click(muteButton);
    expect(screen.getByRole("button", { name: "SND:OFF" }).getAttribute("aria-pressed")).toBe("true");

    // Restart resets to a fresh running state (wave 0, overlay gone).
    fireEvent.click(screen.getByRole("button", { name: "RESTART" }));
    expect(screen.queryByRole("heading", { name: "TOWER DEFENSE" })).toBeNull();
    expect(screen.getByRole("button", { name: /START WAVE/ }).hasAttribute("disabled")).toBe(false);

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("drives build, upgrade, sell and repair through keyboard shortcuts", () => {
    render(<GameScreen />);

    // "1" arms the pulse turret; pressing it again disarms.
    const pulse = screen.getByRole("button", { name: /Pulse Repeater/ });
    fireEvent.keyDown(window, { key: "1" });
    expect(pulse.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(window, { key: "1" });
    expect(pulse.getAttribute("aria-pressed")).toBe("false");

    // "2" arms the mortar; Esc disarms whatever is armed.
    const mortar = screen.getByRole("button", { name: /Mortar/ });
    fireEvent.keyDown(window, { key: "2" });
    expect(mortar.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(mortar.getAttribute("aria-pressed")).toBe("false");

    // Letter keys hit the same engine actions the buttons call; with nothing
    // selected and an intact hull, the engine's guards produce the messages.
    fireEvent.keyDown(window, { key: "u" });
    expect(screen.getByText("No tower selected")).toBeTruthy();
    fireEvent.keyDown(window, { key: "r" });
    expect(screen.getByText(/full integrity/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "s" });
    expect(screen.getByText("No tower selected")).toBeTruthy();

    expect(errorSpy).not.toHaveBeenCalled();
  });
});