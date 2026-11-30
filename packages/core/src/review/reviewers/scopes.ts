import picomatch from "picomatch";

export const DOCUMENTATION_FILES = ["**/*.{md,mdx,markdown,txt,rst,adoc}", "**/LICENSE*"];

export const TEST_FILES = [
  "**/*.{test,spec}.*",
  "**/*_test.{go,py}",
  "**/test_*.py",
  "**/{__tests__,__fixtures__,__snapshots__,__mocks__}/**",
  "**/{test,tests,fixtures,testdata}/**",
];

const isTest = picomatch(TEST_FILES, { dot: true, nocase: true });

export function isTestFile(path: string): boolean {
  return isTest(path);
}
