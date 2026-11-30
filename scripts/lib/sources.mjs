import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * The files under scripts/ and each package's src/ whose path, relative to
 * that directory, passes `keep`.
 * @param {string} root
 * @param {(file: string) => boolean} keep
 */
export function filesUnderSources(root, keep) {
  const dirs = [
    join(root, "scripts"),
    ...readdirSync(join(root, "packages")).map((name) => join(root, "packages", name, "src")),
  ];
  return dirs.flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(keep)
      .map((file) => join(dir, file)),
  );
}

/**
 * The scripts and the packages' sources, tests and their fakes left out.
 * @param {string} root
 */
export function sourceFiles(root) {
  return filesUnderSources(
    root,
    (file) => /\.(ts|mjs)$/.test(file) && !/\.(test|fakes)\.|node_modules/.test(file),
  );
}
