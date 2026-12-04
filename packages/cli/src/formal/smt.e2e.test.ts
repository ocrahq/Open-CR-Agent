import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formalChecker } from "./checker.js";
import { runSmt, z3Entry } from "./smt.js";

const signal = new AbortController().signal;
const smt = (script: string) => formalChecker({}).run({ tool: "smt", script }, signal);

describe("the Z3 child process", () => {
  it("answers with the assignment that satisfies a script", async () => {
    const answer = await smt(
      "(declare-const fix_applied Bool)\n(declare-const n Int)\n(assert (> n 41))\n(assert (< n 43))\n(assert (not fix_applied))",
    );
    expect(answer).toEqual({ status: "found", witness: "n -> 42" });
  });

  it("answers none for a script nothing satisfies", async () => {
    expect(await smt("(declare-const n Int)\n(assert (> n 1))\n(assert (< n 1))")).toEqual({
      status: "none",
    });
  });

  it("fails on text that is not SMT-LIB", async () => {
    expect(await smt("(assert (> n")).toEqual({ status: "failed", reason: "solver_failed" });
  });

  it("stops at its time limit on a question it cannot settle", async () => {
    const hard = [
      "(declare-const x Int)",
      "(declare-const y Int)",
      "(declare-const z Int)",
      "(assert (> x 1))(assert (> y 1))(assert (> z 1))",
      "(assert (= (+ (* x x x) (* y y y)) (* z z z)))",
    ].join("\n");
    const entry = z3Entry() ?? "";
    const answer = await runSmt(entry, hard, signal, { timeoutMs: 300, memoryMb: 512 });
    expect(answer).toEqual({ status: "failed", reason: "timeout" });
  });

  it("does not let a script pull in a file of the machine", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ocra-smt-"));
    try {
      const planted = join(dir, "planted.smt2");
      await writeFile(planted, "(assert false)\n");
      // Read, the planted file would leave nothing that satisfies the script.
      const answer = await smt(`(include "${planted}")\n(declare-const n Int)\n(assert (= n 7))`);
      expect(answer).toEqual({ status: "found", witness: "n -> 7" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
