import { describe, expect, it } from "vitest";
import type { Finding } from "../domain.js";
import { claimKind, toolFor } from "./qualify.js";

const finding = (title: string, body: string, overrides: Partial<Finding> = {}): Finding => ({
  id: "1",
  fingerprint: "f".repeat(16),
  reviewer: "correctness",
  provenance: { task: "t" },
  anchor: { method: "hunk", inDiff: true },
  status: "new",
  category: "correctness",
  severity: "warning",
  file: "src/a.ts",
  existingCode: "x",
  title,
  body,
  evidence: [],
  ...overrides,
});

describe("which findings get a formal check", () => {
  it.each([
    ["Lost update on the balance", "Two requests read the same balance and both write."],
    ["Double submit charges twice", "A second click sends the same payment again."],
    ["Permission is checked after the write", "The row is saved before the role check runs."],
    ["Race between refresh and logout", "The token is refreshed concurrently."],
  ])("takes an order of events: %s", (title, body) => {
    expect(claimKind(finding(title, body))).toBe("event_order");
  });

  it.each([
    ["Off-by-one in the page loop", "The loop reads one element past the end."],
    ["Discount rounds the wrong way", "A 12.5% discount on 99 cents rounds up."],
    ["Index can equal the length", "The guard uses <= where the array needs <."],
    ["Viewer role can delete", "The permission table lets the viewer role through."],
  ])("takes a property of one input: %s", (title, body) => {
    expect(claimKind(finding(title, body))).toBe("single_input");
  });

  it("leaves out what a solver cannot say anything about", () => {
    expect(claimKind(finding("Misleading name", "The function no longer parses."))).toBeUndefined();
  });

  it("leaves out suggestions and findings the report does not stand behind", () => {
    const text = [
      "Off-by-one in the page loop",
      "The loop reads one element past the end.",
    ] as const;
    expect(claimKind(finding(...text, { severity: "suggestion" }))).toBeUndefined();
    expect(claimKind(finding(...text, { lowConfidence: true }))).toBeUndefined();
    expect(claimKind(finding(...text, { severity: "critical" }))).toBe("single_input");
  });

  it("sends an order of events to the model checker only where there is one", () => {
    expect(toolFor("event_order", ["smt", "tlc"])).toBe("tlc");
    expect(toolFor("event_order", ["smt"])).toBe("smt");
    expect(toolFor("single_input", ["smt", "tlc"])).toBe("smt");
    expect(toolFor("single_input", [])).toBeUndefined();
  });
});
