import { setTimeout as sleep } from "node:timers/promises";
import type { Output } from "./output.js";

// Before a step that leaves the machine (a commit, a push), a few seconds in
// which Esc cancels and doing nothing goes ahead. True: go ahead.
export type Countdown = (what: string, seconds: number) => Promise<boolean>;

export interface KeyInput {
  isRaw?: boolean;
  setRawMode(on: boolean): unknown;
  on(event: "data", listener: (chunk: Buffer | string) => void): unknown;
  off(event: "data", listener: (chunk: Buffer | string) => void): unknown;
  resume(): unknown;
  pause(): unknown;
}

const ESC = "\u001b";
// Raw mode keeps Ctrl-C from the process: it cancels here like Esc.
const CTRL_C = "\u0003";
const SECOND_MS = 1_000;

export function terminalCountdown(
  input: KeyInput,
  out: Output,
  wait: (ms: number, signal: AbortSignal) => Promise<unknown> = (ms, signal) =>
    sleep(ms, undefined, { signal }),
): Countdown {
  return async (what, seconds) => {
    const pressed = new AbortController();
    const onKey = (chunk: Buffer | string) => {
      const key = chunk.toString();
      if (key === ESC || key.includes(CTRL_C)) pressed.abort();
    };
    const wasRaw = input.isRaw === true;
    input.setRawMode(true);
    input.on("data", onKey);
    input.resume();
    try {
      for (let left = seconds; left > 0; left -= 1) {
        out.write(`\r\u001b[2K  Esc to cancel · ${what} in ${left}s`);
        await wait(SECOND_MS, pressed.signal).catch(() => {});
        if (pressed.signal.aborted) return false;
      }
      return true;
    } finally {
      out.write("\r\u001b[2K");
      input.off("data", onKey);
      input.setRawMode(wasRaw);
      input.pause();
    }
  };
}
