import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("keeps ignored files out of the Git index even when force-added", () => {
  const ignored = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--ignored", "--exclude-per-directory=.gitignore"],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" },
  );
  expect(ignored.split("\0").filter(Boolean)).toEqual([]);
});
