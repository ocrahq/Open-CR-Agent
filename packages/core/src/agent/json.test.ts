import { describe, expect, it } from "vitest";
import { parseJsonAnswer } from "./json.js";

describe("parseJsonAnswer", () => {
  it("reads bare, fenced and surrounded JSON", () => {
    expect(parseJsonAnswer('[{"label":"a","files":[0]}]')).toEqual([{ label: "a", files: [0] }]);
    expect(parseJsonAnswer('```json\n[{"label":"a","files":[0]}]\n```')).toEqual([
      { label: "a", files: [0] },
    ]);
    expect(parseJsonAnswer('Here are the groups:\n[{"label":"a","files":[0]}]\nDone.')).toEqual([
      { label: "a", files: [0] },
    ]);
  });

  it("skips bracketed prose before the JSON", () => {
    expect(
      parseJsonAnswer(
        'As noted in [1], the guard now holds.\n{"verdict":"resolves","reason":"see [2]"}',
      ),
    ).toEqual({ verdict: "resolves", reason: "see [2]" });
    expect(parseJsonAnswer('{"verdict":"unsure"} (per [1])')).toEqual({ verdict: "unsure" });
    expect(parseJsonAnswer('Answer: {"note":"a } in a string"}')).toEqual({
      note: "a } in a string",
    });
  });

  it("prefers a fenced answer, then the longest value, then the first tie", () => {
    expect(parseJsonAnswer('{"outside":"longer"}\n```json\n[1]\n```')).toEqual([1]);
    expect(parseJsonAnswer("[1] [222] [333] [4]")).toEqual([222]);
  });

  it("retains a nested answer inside malformed prose", () => {
    const value = { nested: [{ text: 'a "quote", a bracket ] and a backslash \\' }] };
    expect(parseJsonAnswer(`[broken [mismatch} then { ${JSON.stringify(value)}`)).toEqual(value);
  });

  it("recovers a complete answer after a long run of unclosed brackets", () => {
    const answer = `${"[".repeat(60_000)}{"ok":true}`;
    const start = performance.now();
    expect(parseJsonAnswer(answer)).toEqual({ ok: true });
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("rejects bracketed prose that holds no JSON", () => {
    expect(() => parseJsonAnswer("See [the docs] and {this}.")).toThrow(
      expect.objectContaining({
        code: "RUNTIME_INVALID_OUTPUT",
        message: "the model's JSON did not parse",
      }),
    );
  });

  it("rejects answers without JSON", () => {
    expect(() => parseJsonAnswer("I cannot group these files.")).toThrow(
      "the model answered without JSON",
    );
  });
});
