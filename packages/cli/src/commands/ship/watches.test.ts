import { readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askStop, type HeldWatch, holdWatch } from "./watches.js";

let home: string;
let env: Record<string, string>;
const START = { root: "/work/api", number: 92, label: "#92", branch: "fix/retry", startedAt: 1 };
const STATE = { rounds: 2, costUsd: 0.5, items: {} };

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "ocra-ship-watches-"));
  env = { XDG_CONFIG_HOME: home, APPDATA: home };
});

afterEach(() => rm(home, { recursive: true, force: true }));

async function held(): Promise<HeldWatch> {
  const h = await holdWatch(env, START);
  if ("heldBy" in h) throw new Error("held by another");
  return h;
}

describe("the watch files", () => {
  it("lets ocra ship stop reach the watch of the branch, and keeps the rounds for the next one", async () => {
    const watch = await held();
    await watch.keep(STATE);
    expect(await watch.stopAsked()).toBe(false);
    expect(await askStop(env, "/work/other", { branch: "fix/retry" })).toBe("none");
    expect(await askStop(env, "/work/api", { branch: "fix/retry" })).toMatchObject({ number: 92 });
    expect(await watch.stopAsked()).toBe(true);
    await watch.end();
    expect(await askStop(env, "/work/api", {})).toBe("none");

    const again = await held();
    expect(again.watch.state).toEqual(STATE);
    expect(await again.stopAsked()).toBe(false);
  });

  it("will not take a change request another running process watches", async () => {
    const watch = await held();
    const dir = join(home, "ocra", "ship");
    const file = join(dir, readdirSync(dir).find((n) => n.endsWith(".json")) as string);
    const text = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...text, pid: process.ppid }));
    expect(await holdWatch(env, START)).toEqual({ heldBy: process.ppid });
    await watch.end();
  });
});
