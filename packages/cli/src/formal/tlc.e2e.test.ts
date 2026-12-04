import { describe, expect, it } from "vitest";
import { runTlc, tlcInstall } from "./tlc.js";

// Runs only on a machine with Java and OCRA_TLA2TOOLS_JAR set: ocra never
// downloads the TLA+ tools, so CI has none.
const install = tlcInstall(process.env);
const signal = new AbortController().signal;

const MODULE = `---- MODULE OcraCheck ----
EXTENDS Naturals
CONSTANT FixApplied
VARIABLES balance, pending
Init == balance = 10 /\\ pending = 2
Next == /\\ pending > 0
        /\\ pending' = pending - 1
        /\\ balance' = IF FixApplied /\\ balance < 8 THEN balance ELSE balance - 8
Safe == balance <= 10
====
`;
const config = (fixApplied: boolean, invariant = "Safe") =>
  `CONSTANT FixApplied = ${fixApplied ? "TRUE" : "FALSE"}\nINIT Init\nNEXT Next\nINVARIANT ${invariant}\n`;

describe.skipIf(install === undefined)("TLC", () => {
  const tlc = (module: string, cfg: string) =>
    runTlc(install ?? { java: "", jar: "" }, module, cfg, signal);

  it("reports the states it reached when the invariant holds", async () => {
    expect(await tlc(MODULE, config(true))).toEqual({ status: "none", states: 3 });
  });

  it("answers with the trace to a state that breaks the invariant", async () => {
    const module = MODULE.replace("Safe == balance <= 10", "Safe == balance >= 2");
    const answer = await tlc(module, config(false));
    expect(answer.status).toBe("found");
    expect(answer.status === "found" ? answer.witness : "").toContain("balance = ");
  });

  it("fails on text that is not TLA+", async () => {
    expect(await tlc("---- MODULE OcraCheck ----\nInit ==\n====\n", config(false))).toEqual({
      status: "failed",
      reason: "solver_failed",
    });
  });
});
