import type { MendResult, MendState } from "@open-cr-agent/cloud-contract";
import { errorMessage } from "@open-cr-agent/core";
import { forTerminal } from "../../io/terminal.js";

export const WATCH_POLL_MS = 60_000;
export const WATCH_DAYS = 7;
const WATCH_MS = WATCH_DAYS * 24 * 60 * 60 * 1000;
// Polls in a row that fail before the watch gives up: a short outage passes, a revoked token does not.
const FAILURES_IN_A_ROW = 5;

export interface Look {
  state: "open" | "merged" | "closed";
  head: string;
}

export interface WatchPorts {
  look(): Promise<Look>;
  round(state: MendState | undefined): Promise<MendResult | "interrupted">;
  stopAsked(): Promise<boolean>;
  keep(state: MendState): Promise<void>;
  pause(ms: number): Promise<void>;
  now(): number;
  say(line: string): void;
  signal: AbortSignal;
}

export type WatchEnd =
  | "merged"
  | "closed"
  | "stopped"
  | "expired"
  | "capped"
  | "not_writable"
  | "failing"
  | "interrupted";

// ocra ship's watch: the scheduler ADR-0078 leaves to whoever runs the
// rounds, here on the author's machine. Each poll looks at the change
// request; a new head, or checks still running on the last, gets one round
// of ocra mend on its checks and conflicts. Ready to merge is said, not
// acted on: the watch goes on until the change request merges or closes,
// a week passes, someone stops it, or the rounds run out.
export async function watchChange(
  ports: WatchPorts,
  options: { label: string; startedAt: number; state?: MendState },
): Promise<WatchEnd> {
  let state = options.state;
  let roundHead: string | undefined;
  let waiting = false;
  let said = "";
  let failures = 0;
  const once = (key: string, line: string) => {
    if (key !== said) ports.say(line);
    said = key;
  };
  while (true) {
    if (ports.signal.aborted) return "interrupted";
    if (await ports.stopAsked()) {
      ports.say(`Stopped watching ${options.label}.`);
      return "stopped";
    }
    if (ports.now() - options.startedAt >= WATCH_MS) {
      ports.say(`Watched ${options.label} for ${WATCH_DAYS} days; the watch ends here.`);
      return "expired";
    }
    try {
      const look = await ports.look();
      if (look.state !== "open") {
        ports.say(`${options.label} ${look.state}. The watch ends here.`);
        return look.state;
      }
      if (look.head !== roundHead || waiting) {
        const result = await ports.round(state);
        if (result === "interrupted") return "interrupted";
        state = result.state;
        await ports.keep(state);
        roundHead = result.outcome === "head_moved" ? undefined : result.headSha;
        waiting = result.outcome === "waiting";
        const ended = tell(result, options.label, once, ports.say);
        if (ended) return ended;
      }
      failures = 0;
    } catch (error) {
      failures += 1;
      ports.say(`! ${forTerminal(errorMessage(error))}`);
      if (failures >= FAILURES_IN_A_ROW) {
        ports.say(
          `${options.label} could not be read ${failures} times in a row; the watch ends here.`,
        );
        return "failing";
      }
    }
    await ports.pause(WATCH_POLL_MS);
  }
}

function tell(
  result: MendResult,
  label: string,
  once: (key: string, line: string) => void,
  say: (line: string) => void,
): WatchEnd | undefined {
  const head = result.headSha.slice(0, 7);
  const open = result.items.filter((i) => i.outcome !== "fixed");
  switch (result.outcome) {
    case "committed": {
      const sha = result.commitSha?.slice(0, 7) ?? "";
      const fixed = result.items.filter((i) => i.outcome === "fixed");
      say(`✓ Fixed ${fixed.map(what).join(", ")} in ${sha} · pushed · undo: git revert ${sha}`);
      return undefined;
    }
    case "waiting":
      once(`waiting ${head}`, `◷ Watching ${label} · waiting for checks on ${head}`);
      return undefined;
    case "nothing":
      if (open.length === 0) {
        once(
          `ready ${head}`,
          `✓ Ready to merge as far as checks and conflicts go, at ${head}. ocra never approves or merges.`,
        );
      } else {
        once(`left ${head}`, `! Left for you at ${head}: ${open.map(what).join(", ")}`);
      }
      return undefined;
    case "stopped":
      say(`ocra reached its ${result.stopped} limit on ${label}; the rest is yours.`);
      return "capped";
    case "not_writable":
      say(`ocra cannot push to ${label}'s branch; the watch ends here.`);
      return "not_writable";
    default:
      return undefined;
  }
}

function what(item: MendResult["items"][number]): string {
  const name = item.check ?? item.conflict ?? item.fingerprint;
  const kind = item.check !== null ? "check" : item.conflict !== null ? "conflict in" : "finding";
  return forTerminal(`${kind} ${name.replace(/\s+/g, " ")}`);
}
