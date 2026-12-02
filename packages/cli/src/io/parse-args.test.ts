import { describe, expect, it } from "vitest";
import { parseArgs } from "./parse-args.js";
import { UsageError } from "./usage-error.js";

const options = { from: { type: "string" }, help: { type: "boolean", short: "h" } } as const;

const refusal = (args: string[], allowPositionals = false) => {
  try {
    parseArgs({ args, options, strict: true, allowPositionals });
  } catch (error) {
    return error;
  }
  throw new Error("parsed");
};

describe("parseArgs", () => {
  it("parses what node:util parses", () => {
    expect(parseArgs({ args: ["--from", "main", "-h"], options, strict: true }).values).toEqual({
      from: "main",
      help: true,
    });
  });

  it.each([
    [["--nope"], false, "Unknown option: --nope"],
    [["-z"], true, "Unknown option: -z"],
    [["extra"], false, "Unexpected argument: extra"],
    [["--from"], false, "--from needs a value"],
    [
      ["--from", "--help"],
      false,
      "--from needs a value; write --from=<value> for one that starts with -",
    ],
    [["--help=yes"], false, "--help takes no value"],
  ])("says %j is refused in the CLI's words", (args, positionals, message) => {
    const error = refusal(args, positionals);
    expect(error).toBeInstanceOf(UsageError);
    expect((error as UsageError).message).toBe(message);
  });
});
