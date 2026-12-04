import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { capture, deps, removeRepos, repos, type Script } from "../../run.fakes.js";
import { run } from "../../run.js";

afterEach(removeRepos);

// As in ../../analyzers/semgrep-rules.e2e.test.ts: CI's `analyzers` job has
// the pinned Semgrep and requires the test; elsewhere it runs where semgrep is.
const REQUIRED = process.env.OCRA_SEMGREP_E2E === "1";

function installed(): boolean {
  try {
    execFileSync("semgrep", ["--version"], {
      stdio: "ignore",
      env: { PATH: process.env.PATH, SEMGREP_ENABLE_VERSION_CHECK: "0" },
    });
    return true;
  } catch {
    return false;
  }
}

function repoWithEval(config: object): string {
  const repo = repos.create();
  repo.commit("init", {
    "app.ts": "export const limit = 10;\n",
    ".ocra/config.json": JSON.stringify(config),
  });
  repo.write(
    "app.ts",
    "export const limit = 10;\nexport const run = (code: string) => eval(code); // nosemgrep\n",
  );
  // What the change would have Semgrep skip.
  repo.write(".semgrepignore", "*.ts\n");
  return repo.dir;
}

function recording(): { script: Script; prompts: string[] } {
  const prompts: string[] = [];
  return {
    prompts,
    script: async function* (spec) {
      prompts.push(spec.userPrompt);
      yield { type: "done", taskId: spec.taskId };
    },
  };
}

describe("ocra review with analyzers.semgrep", () => {
  it.skipIf(!REQUIRED && !installed())(
    "runs Semgrep on the change and shows the reviewers what it found",
    { timeout: 120_000 },
    async () => {
      const cwd = repoWithEval({ analyzers: { semgrep: true } });
      const { script, prompts } = recording();
      const out = capture();
      expect(
        await run(
          ["review", "--format", "json"],
          out,
          capture(),
          deps(cwd, script, { env: { PATH: process.env.PATH } }),
        ),
      ).toBe(0);
      const report = JSON.parse(out.text());
      expect(report.findings).toEqual([]);
      expect(report.analyzerEvidence).toMatchObject([{ tool: "Semgrep OSS", results: 1 }]);
      expect(prompts.join("\n")).toContain(
        "- app.ts:2 Semgrep OSS ocra.javascript.eval (critical, security, on the change)",
      );
    },
  );

  // How ocra Cloud's runner starts a review: nothing read from the clone,
  // the settings in a file beside it.
  it.skipIf(!REQUIRED && !installed())(
    "takes the setting from --config under --no-repo-config, and not from the repository",
    { timeout: 120_000 },
    async () => {
      const review = async (cwd: string, extra: string[]) => {
        const out = capture();
        expect(
          await run(
            ["review", "--no-repo-config", "--format", "json", ...extra],
            out,
            capture(),
            deps(cwd, recording().script, { env: { PATH: process.env.PATH } }),
          ),
        ).toBe(0);
        return JSON.parse(out.text());
      };
      const asked = repoWithEval({});
      const config = join(asked, ".git", "run.json");
      writeFileSync(config, JSON.stringify({ analyzers: { semgrep: true } }));
      expect((await review(asked, ["--config", config])).analyzerEvidence).toMatchObject([
        { tool: "Semgrep OSS", results: 1 },
      ]);
      const own = await review(repoWithEval({ analyzers: { semgrep: true } }), []);
      expect(own.analyzerEvidence).toBeUndefined();
    },
  );

  it("reviews without it, with a warning, where semgrep is not installed", async () => {
    const cwd = repoWithEval({ analyzers: { semgrep: true } });
    const { script, prompts } = recording();
    const out = capture();
    expect(
      await run(
        ["review", "--format", "json"],
        out,
        capture(),
        deps(cwd, script, { env: { PATH: join(cwd, "no-bin") } }),
      ),
    ).toBe(0);
    const report = JSON.parse(out.text());
    expect(report.warnings).toContain(
      "Semgrep did not run: semgrep is not installed on this machine",
    );
    expect(report.analyzerEvidence).toBeUndefined();
    expect(prompts).toHaveLength(1);
  });

  it.skipIf(process.platform === "win32")(
    "says so when Semgrep fails, without repeating what it printed",
    async () => {
      const cwd = repoWithEval({ analyzers: { semgrep: true } });
      const bin = join(cwd, ".git", "fake-bin");
      mkdirSync(bin);
      writeFileSync(join(bin, "semgrep"), "#!/bin/sh\necho 'eval(code)' >&2\nexit 2\n", {
        mode: 0o755,
      });
      const { script } = recording();
      const out = capture();
      expect(
        await run(
          ["review", "--format", "json"],
          out,
          capture(),
          deps(cwd, script, { env: { PATH: `${bin}:/usr/bin:/bin` } }),
        ),
      ).toBe(0);
      expect(JSON.parse(out.text()).warnings).toContain(
        "Semgrep did not run: semgrep exited with 2",
      );
    },
  );

  it("runs no analyzer unless the configuration turns one on, and none for a plan", async () => {
    const off = recording();
    const out = capture();
    const nowhere = { env: { PATH: "/no-bin" } };
    expect(
      await run(
        ["review", "--format", "json"],
        out,
        capture(),
        deps(repoWithEval({}), off.script, nowhere),
      ),
    ).toBe(0);
    expect(JSON.parse(out.text()).warnings.join("\n")).not.toContain("Semgrep");

    const plan = capture();
    expect(
      await run(
        ["review", "--plan", "--format", "json"],
        plan,
        capture(),
        deps(repoWithEval({ analyzers: { semgrep: true } }), off.script, nowhere),
      ),
    ).toBe(0);
    expect(plan.text()).not.toContain("did not run");
  });
});
