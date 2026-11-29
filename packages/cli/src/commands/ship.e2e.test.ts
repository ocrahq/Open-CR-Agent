import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ScratchRepo, scratchRepos } from "@open-cr-agent/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capture } from "../run.fakes.js";
import type { ReviewDeps } from "./review/deps.js";
import { shipCommand } from "./ship.js";

const repos = scratchRepos("ocra-ship-");
let config: string;

beforeEach(async () => {
  config = await mkdtemp(join(tmpdir(), "ocra-ship-config-"));
});

afterEach(async () => {
  repos.removeAll();
  await rm(config, { recursive: true, force: true });
});

function clone(): ScratchRepo {
  const remote = join(repos.create().dir, "remote.git");
  const r = repos.create();
  r.git("init", "-q", "--bare", "-b", "main", remote);
  r.git("remote", "add", "origin", remote);
  r.commit("base", { "app.ts": "one\ntwo\n" });
  r.git("push", "-q", "origin", "main");
  r.git("fetch", "-q", "origin");
  return r;
}

// No model runs in these: each ends before the review.
async function ocra(r: ScratchRepo, ...argv: string[]) {
  const out = capture();
  const err = capture();
  const deps = {
    cwd: r.dir,
    env: { GITHUB_TOKEN: "ghs_secret", XDG_CONFIG_HOME: config, APPDATA: config },
    fetch: (async () => Response.json([])) as typeof fetch,
    now: () => 0,
  } as unknown as ReviewDeps;
  const code = await shipCommand(argv, { out, err }, deps).catch((error: Error) => {
    err.write(error.message);
    return 2;
  });
  return { code, out: out.text(), err: err.text() };
}

describe("ocra ship", () => {
  it("asks for --yes where no terminal can take Esc", async () => {
    const r = clone();
    expect((await ocra(r, "--repo", "o/r")).err).toContain("pass --yes");
  });

  it("works only on a branch of its own, with commits and no changes of the author's", async () => {
    const r = clone();
    expect((await ocra(r, "--repo", "o/r", "--yes")).err).toContain("not on main");
    r.git("switch", "-q", "-c", "feat/a");
    const nothing = await ocra(r, "--repo", "o/r", "--yes");
    expect(nothing).toMatchObject({ code: 0 });
    expect(nothing.out).toContain("Nothing to ship: feat/a has no commits on top of main.");
    r.commit("feat: a", { "a.ts": "a\n" });
    r.write("app.ts", "changed\n");
    expect((await ocra(r, "--repo", "o/r", "--yes")).err).toContain(
      "Commit or stash your changes first",
    );
  });

  it("says when no watch runs here to stop", async () => {
    const r = clone();
    expect((await ocra(r, "stop")).out).toBe("No ocra ship is watching here.\n");
    expect((await ocra(r, "stop", "7", "8")).err).toContain("Too many arguments");
  });
});
