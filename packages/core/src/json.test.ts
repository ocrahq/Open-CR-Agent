import { describe, expect, it } from "vitest";
import { parseJson } from "./json.js";

describe("parseJson", () => {
  it("reads a JSON text", () => {
    expect(parseJson('{"a":[1,null]}')).toEqual({ a: [1, null] });
    expect(parseJson("null")).toBeNull();
  });

  it("is undefined for text that is not JSON", () => {
    expect(parseJson("")).toBeUndefined();
    expect(parseJson("{")).toBeUndefined();
  });
});
