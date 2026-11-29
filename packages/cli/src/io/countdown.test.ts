import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { type KeyInput, terminalCountdown } from "./countdown.js";

function keys(): KeyInput & { press(key: string): void; raw: boolean[] } {
  const events = new EventEmitter();
  const raw: boolean[] = [];
  return {
    raw,
    setRawMode: (on: boolean) => raw.push(on),
    on: (event, listener) => events.on(event, listener),
    off: (event, listener) => events.off(event, listener),
    resume: () => {},
    pause: () => {},
    press: (key) => events.emit("data", Buffer.from(key)),
  };
}

describe("the countdown before a commit or a push", () => {
  it("goes ahead when nothing is pressed, counting down each second", async () => {
    const input = keys();
    let text = "";
    const ticks: number[] = [];
    const countdown = terminalCountdown(input, { write: (t) => (text += t) }, async (ms) => {
      ticks.push(ms);
    });
    expect(await countdown("committing", 3)).toBe(true);
    expect(ticks).toEqual([1000, 1000, 1000]);
    expect(text).toContain("Esc to cancel · committing in 3s");
    expect(text).toContain("committing in 1s");
    expect(input.raw).toEqual([true, false]);
  });

  it("stops at Esc and at Ctrl-C, and leaves the terminal as it found it", async () => {
    for (const key of ["\u001b", "\u0003"]) {
      const input = keys();
      const countdown = terminalCountdown(input, { write: () => {} }, async () => {
        input.press(key);
      });
      expect(await countdown("pushing", 3)).toBe(false);
      expect(input.raw).toEqual([true, false]);
    }
  });

  it("takes an arrow key for no answer", async () => {
    const input = keys();
    const countdown = terminalCountdown(input, { write: () => {} }, async () => {
      input.press("\u001b[A");
    });
    expect(await countdown("pushing", 2)).toBe(true);
  });
});
