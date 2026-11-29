import type { MendResult } from "@open-cr-agent/cloud-contract";
import { describe, expect, it } from "vitest";
import { type Look, WATCH_POLL_MS, type WatchPorts, watchChange } from "./watch.js";

const STATE = { rounds: 1, costUsd: 0, items: {} };

function result(over: Partial<MendResult>): MendResult {
  return {
    headSha: "aaaaaaa1",
    outcome: "nothing",
    stopped: null,
    commitSha: null,
    mergeParent: null,
    items: [],
    state: STATE,
    usage: {
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      costUsd: 0,
    },
    ...over,
  } as MendResult;
}

const check = (name: string, outcome: string) => ({
  fingerprint: `check-${name}`,
  check: name,
  conflict: null,
  resolved: null,
  regions: [],
  outcome,
  reason: null,
  cause: null,
  edits: [],
});

// A change request whose looks and rounds play out in order, the last of each repeating.
function ports(looks: Look[], rounds: MendResult[], extra: Partial<WatchPorts> = {}) {
  const said: string[] = [];
  const kept: unknown[] = [];
  let time = 0;
  let ran = 0;
  const pauses: number[] = [];
  const p: WatchPorts = {
    look: async () => looks.shift() ?? { state: "merged", head: "x" },
    round: async () => {
      ran += 1;
      return rounds.shift() ?? result({});
    },
    stopAsked: async () => false,
    keep: async (s) => void kept.push(s),
    pause: async (ms) => {
      pauses.push(ms);
      time += ms;
    },
    now: () => time,
    say: (line) => said.push(line),
    signal: new AbortController().signal,
    ...extra,
  };
  return { p, said, kept, pauses, ran: () => ran };
}

describe("ocra ship's watch", () => {
  it("runs a round on each new head and again while its checks run, then says ready once", async () => {
    const open = (head: string): Look => ({ state: "open", head });
    const w = ports(
      [open("aaaaaaa1"), open("aaaaaaa1"), open("bbbbbbb2"), open("bbbbbbb2"), open("bbbbbbb2")],
      [
        result({ outcome: "waiting" }),
        result({
          outcome: "committed",
          commitSha: "bbbbbbb2",
          items: [check("test (node 22)", "fixed")] as MendResult["items"],
        }),
        result({ headSha: "bbbbbbb2", outcome: "nothing" }),
      ],
    );
    expect(await watchChange(w.p, { label: "#92", startedAt: 0 })).toBe("merged");
    expect(w.ran()).toBe(3);
    expect(w.said).toEqual([
      "◷ Watching #92 · waiting for checks on aaaaaaa",
      "✓ Fixed check test (node 22) in bbbbbbb · pushed · undo: git revert bbbbbbb",
      "✓ Ready to merge as far as checks and conflicts go, at bbbbbbb. ocra never approves or merges.",
      "#92 merged. The watch ends here.",
    ]);
    expect(w.kept).toHaveLength(3);
    expect(w.pauses.every((ms) => ms === WATCH_POLL_MS)).toBe(true);
  });

  it("ends at the rounds' limit, at ocra ship stop and after a week", async () => {
    const open: Look = { state: "open", head: "aaaaaaa1" };
    const capped = ports([open], [result({ outcome: "stopped", stopped: "rounds" })]);
    expect(await watchChange(capped.p, { label: "#7", startedAt: 0 })).toBe("capped");
    expect(capped.said.at(-1)).toBe("ocra reached its rounds limit on #7; the rest is yours.");

    const stopped = ports([open], [], { stopAsked: async () => true });
    expect(await watchChange(stopped.p, { label: "#7", startedAt: 0 })).toBe("stopped");
    expect(stopped.ran()).toBe(0);

    const week = 7 * 24 * 60 * 60 * 1000;
    const old = ports([open], [], { now: () => week });
    expect(await watchChange(old.p, { label: "#7", startedAt: 0 })).toBe("expired");
  });

  it("names what it leaves for a person, and gives up after five failed looks in a row", async () => {
    const open: Look = { state: "open", head: "aaaaaaa1" };
    const left = ports(
      [open, open, { state: "closed", head: "aaaaaaa1" }],
      [result({ items: [check("lint", "needs_human")] as MendResult["items"] })],
    );
    expect(await watchChange(left.p, { label: "!3", startedAt: 0 })).toBe("closed");
    expect(left.said[0]).toBe("! Left for you at aaaaaaa: check lint");
    expect(left.ran()).toBe(1);

    const failing = ports([], [], {
      look: async () => {
        throw new Error("Bad credentials\u001b[31m");
      },
    });
    expect(await watchChange(failing.p, { label: "#7", startedAt: 0 })).toBe("failing");
    expect(failing.said.filter((l) => l.startsWith("! Bad credentials"))).toHaveLength(5);
    expect(failing.said.join("\n")).not.toContain("\u001b");
  });
});
