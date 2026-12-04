import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { semgrepAnalyzer } from "./semgrep.js";

const emptyLog = JSON.stringify({
  version: "2.1.0",
  runs: [{ tool: { driver: { name: "Semgrep OSS" } }, results: [] }],
});

type Call = { args: readonly string[]; cwd: string; env: Record<string, string>; files: string[] };

// Stands in for the semgrep binary: records how it was started and what it
// was given to scan, and writes the log the real one would.
function recorded(log = emptyLog) {
  const calls: Call[] = [];
  const analyzer = semgrepAnalyzer({
    env: { PATH: "/bin", HTTPS_PROXY: "http://proxy.example", GITHUB_TOKEN: "ghs_secret" },
    rulesDir: "/rules",
    exec: async (args, { cwd, env }) => {
      const files = readdirSync(cwd, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(cwd, join(entry.parentPath, entry.name)).split(sep).join("/"));
      calls.push({ args, cwd, env, files: files.sort() });
      writeFileSync(args[args.indexOf("--output") + 1] ?? "", log);
    },
  });
  return { analyzer, calls };
}

const never = new AbortController().signal;

describe("semgrepAnalyzer", () => {
  it("scans copies of the files with the shipped rules, offline, and removes them", async () => {
    const { analyzer, calls } = recorded();
    const log = await analyzer.analyze(
      [
        { path: "src/a.ts", text: "export const a = 1;\n" },
        { path: "b.py", text: "b = 1\n" },
      ],
      never,
    );
    expect(log.runs).toHaveLength(1);
    const [call] = calls;
    expect(call?.files).toEqual(["b.py", "src/a.ts"]);
    expect(call?.args).toEqual(expect.arrayContaining(["--config", "/rules"]));
    expect(call?.args).toEqual(
      expect.arrayContaining([
        "--metrics=off",
        "--disable-version-check",
        "--disable-nosem",
        "--no-git-ignore",
      ]),
    );
    expect(call?.args.at(-1)).toBe(".");
    expect(existsSync(call?.cwd ?? "")).toBe(false);
  });

  it("gives Semgrep no proxy, token or home of this machine", async () => {
    const { analyzer, calls } = recorded();
    await analyzer.analyze([{ path: "a.ts", text: "" }], never);
    const env = calls[0]?.env ?? {};
    expect(Object.keys(env).sort()).toEqual([
      "HOME",
      "LANG",
      "PATH",
      "SEMGREP_ENABLE_VERSION_CHECK",
      "SEMGREP_SEND_METRICS",
      "SEMGREP_SETTINGS_FILE",
      "XDG_CACHE_HOME",
      "XDG_CONFIG_HOME",
    ]);
    expect(JSON.stringify(env)).not.toContain("ghs_secret");
    expect(env.HOME).toContain("ocra-semgrep-");
  });

  it("writes no file outside the scanned directory, and no ignore file of the change", async () => {
    const { analyzer, calls } = recorded();
    await analyzer.analyze(
      [
        { path: "../escape.ts", text: "x" },
        { path: "/etc/absolute.ts", text: "x" },
        { path: "src/../../escape.ts", text: "x" },
        { path: ".semgrepignore", text: "*\n" },
        { path: "pkg/.semgrepignore", text: "*\n" },
        { path: "src/./kept.ts", text: "x" },
      ],
      never,
    );
    expect(calls[0]?.files).toEqual(["src/kept.ts"]);
  });

  it("removes the copies when Semgrep fails", async () => {
    let cwd = "";
    const analyzer = semgrepAnalyzer({
      env: {},
      exec: async (_args, options) => {
        cwd = options.cwd;
        throw new Error("semgrep exited with 2");
      },
    });
    await expect(analyzer.analyze([{ path: "a.ts", text: "x" }], never)).rejects.toThrow(
      "semgrep exited with 2",
    );
    expect(existsSync(cwd)).toBe(false);
  });

  it("names a rule by its own id, without the path of its file on this machine", async () => {
    const id = "home.runner.node_modules.cli.analyzers.semgrep.ocra.python.eval";
    const { analyzer } = recorded(
      JSON.stringify({
        version: "2.1.0",
        runs: [
          {
            tool: { driver: { name: "Semgrep OSS", rules: [{ id }] } },
            results: [
              {
                ruleId: id,
                message: { text: "m" },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: "a.py" },
                      region: { startLine: 1 },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    const log = await analyzer.analyze([{ path: "a.py", text: "eval(x)\n" }], never);
    expect(JSON.stringify(log)).toContain('"ocra.python.eval"');
    expect(JSON.stringify(log)).not.toContain("home.runner");
  });

  it("refuses a log that is not SARIF", async () => {
    const { analyzer } = recorded("{}");
    await expect(analyzer.analyze([{ path: "a.ts", text: "x" }], never)).rejects.toThrow();
  });
});

describe("the shipped rules", () => {
  const dir = new URL("../../analyzers/semgrep/", import.meta.url);

  it("each have an id of ocra's own, a message and a severity", () => {
    const files = readdirSync(dir).filter((f) => f.endsWith(".yaml"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(new URL(file, dir), "utf8");
      const ids = [...text.matchAll(/^ {2}- id: (.+)$/gm)].map((m) => m[1]);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids)
        expect(id).toMatch(new RegExp(`^ocra\\.${file.replace(".yaml", "")}\\.`));
      expect(text.match(/^ {4}message: /gm)).toHaveLength(ids.length);
      expect(text.match(/^ {4}severity: (ERROR|WARNING)$/gm)).toHaveLength(ids.length);
    }
  });
});
