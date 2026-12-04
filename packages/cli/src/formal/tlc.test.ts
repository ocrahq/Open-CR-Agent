import { describe, expect, it } from "vitest";
import { readTlcOutput, tlcInstall } from "./tlc.js";

const HEADER = [
  "TLC2 Version 2.19 of 08 August 2024",
  "Running breadth-first search Model-Checking with fp 22 and seed 1 with 1 worker.",
  "Parsing file OcraCheck.tla",
  "Semantic processing of module OcraCheck",
  "Starting... (2026-12-04 17:00:00)",
  "Computing initial states...",
  "Finished computing initial states: 1 distinct state generated at 2026-12-04 17:00:00.",
];

describe("TLC's output", () => {
  it("is a counterexample with its trace when the invariant is violated", () => {
    const output = [
      ...HEADER,
      "Error: Invariant Safe is violated.",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ balance = 0",
      "/\\ FixApplied = FALSE",
      "",
      "State 2: <Next line 12, col 3 to line 14, col 20 of module OcraCheck>",
      "/\\ balance = -5",
      "",
      "3 states generated, 2 distinct states found, 0 states left on queue.",
      "Finished in 00s at (2026-12-04 17:00:01)",
    ].join("\r\n");
    expect(readTlcOutput(output)).toEqual({
      status: "found",
      witness: [
        "State 1: <Initial predicate>",
        "/\\ balance = 0",
        "State 2: <Next line 12, col 3 to line 14, col 20 of module OcraCheck>",
        "/\\ balance = -5",
      ].join("\n"),
    });
  });

  it("is no counterexample, with the states reached, when the check completes", () => {
    const output = [
      ...HEADER,
      "Model checking completed. No error has been found.",
      "  Estimates of the probability that TLC did not check all reachable states",
      "1,204 states generated, 1,012 distinct states found, 0 states left on queue.",
    ].join("\n");
    expect(readTlcOutput(output)).toEqual({ status: "none", states: 1012 });
  });

  it("is a failure for a module TLC cannot parse", () => {
    const output = [...HEADER.slice(0, 3), "***Parse Error***", "Residual stack trace follows:"];
    expect(readTlcOutput(output.join("\n"))).toEqual({ status: "failed", reason: "solver_failed" });
  });

  it("is a failure when the output stops before the run's last line", () => {
    expect(readTlcOutput(HEADER.join("\n"))).toEqual({ status: "failed", reason: "solver_failed" });
  });

  it("does not take a model's text for TLC's own line", () => {
    const output = [...HEADER, '  "Model checking completed. No error has been found."'];
    expect(readTlcOutput(output.join("\n"))).toEqual({ status: "failed", reason: "solver_failed" });
  });
});

describe("the TLC installation", () => {
  it("is absent without the tools' path", () => {
    expect(tlcInstall({ PATH: process.env.PATH })).toBeUndefined();
  });

  it("is absent when the path is relative or names no file", () => {
    expect(
      tlcInstall({ PATH: process.env.PATH, OCRA_TLA2TOOLS_JAR: "tla2tools.jar" }),
    ).toBeUndefined();
    expect(
      tlcInstall({ PATH: process.env.PATH, OCRA_TLA2TOOLS_JAR: "/nowhere/tla2tools.jar" }),
    ).toBeUndefined();
  });
});
