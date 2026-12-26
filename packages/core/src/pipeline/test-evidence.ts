import { posix } from "node:path";
import { compareText } from "../text.js";
import { isAllowed } from "./context.js";
import { observeTests, sourcePath, type TestRecord, testPattern } from "./test-history.js";

export interface EvidenceInput {
  files: string[];
  lines: Map<string, string[]>;
  history: { changed: string[]; removed: string[] }[];
}
export interface TestEvidence {
  path: string;
  via: string[];
  coChanges: number;
  together: string[];
  rule: string | null;
}

export function evidencePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 512 &&
    !/[\\:\p{Cc}\p{Cf}]/u.test(path) &&
    !posix.isAbsolute(path) &&
    posix.normalize(path) === path &&
    !path.split("/").some((p) => p === ".." || p === "." || !p) &&
    isAllowed(path)
  );
}

// Only literal relative specifiers. A textual reference is a lead, never proof of coverage.
function dependencies(path: string, lines: string[], files: Set<string>) {
  const result = new Set<string>();
  for (const line of lines) {
    const spec =
      /^\s*(?:(?:import|export)\b[^'"]*?\bfrom\s*|import\s*|\}\s*from\s*)["'](\.[^"']+)["']/.exec(
        line,
      )?.[1];
    if (!spec) continue;
    const target = posix.join(posix.dirname(path), spec);
    const stem = target.replace(/\.[cm]?js$/, "");
    const resolved = [
      target,
      ...[".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js"].map(
        (ext) => stem + ext,
      ),
    ].find((f) => files.has(f));
    if (resolved) result.add(resolved);
  }
  return result;
}

// Deliberately narrow: never compile a pattern supplied by a repository.
function watched(path: string, lines: string[], changed: string[]) {
  for (const line of lines) {
    const glob = /import\.meta\.glob(?:<[^>]+>)?\(["']\.\/\*\*\/\*\.\{([a-z,]+)\}["']/.exec(line);
    if (glob?.[1]) {
      const extensions = glob[1].split(",");
      const dir = posix.dirname(path);
      if (
        changed.some(
          (p) =>
            (dir === "." || p.startsWith(`${dir}/`)) &&
            extensions.includes(posix.extname(p).slice(1)),
        )
      )
        return `${dir}/**/*.{${glob[1]}}`;
    }
    const folder = /\bjoin\(root,\s*["']([.\w-]+)["']\)/.exec(line)?.[1];
    if (
      folder &&
      changed.some((p) => p.startsWith(`${folder}/`)) &&
      lines.some((l) => l.includes("readdirSync("))
    )
      return `${folder}/`;
  }
  return null;
}

export function testEvidence(input: EvidenceInput, selected: string[], exclude: string[]) {
  const files = new Set(input.files.filter(evidencePath));
  const changed = selected.filter(evidencePath);
  const blocked = new Set([...exclude, ...changed]);
  const sources = [...new Set(changed.filter(sourcePath))].sort(compareText);
  const tests = new Map<string, TestRecord>();
  input.history.forEach(({ changed: paths, removed }, order) => {
    const touched = paths.filter((p) => files.has(p) && testPattern.test(p));
    observeTests(
      tests,
      { order, removed },
      touched,
      sources.filter((p) => paths.includes(p)),
      paths.length + removed.length <= 30,
    );
  });
  const deps = new Map<string, Set<string>>();
  for (const [path, lines] of input.lines)
    if (files.has(path)) deps.set(path, dependencies(path, lines, files));
  const candidates: TestEvidence[] = [];
  const weights = new Map<string, number>();
  for (const path of files) {
    if (!testPattern.test(path) || blocked.has(path)) continue;
    const votes = tests.get(path)?.votes;
    const together = sources.filter((p) => votes?.has(p));
    const coChanges = together.reduce((sum, p) => sum + (votes?.get(p) ?? 0), 0);
    const direct = deps.get(path);
    const via: string[] = [];
    let weight = 0;
    for (const source of sources) {
      if (direct?.has(source)) {
        weight += 2;
        if (via.length !== 1) via.splice(0, via.length, source);
      }
      for (const mid of direct ?? []) {
        if (blocked.has(mid) || testPattern.test(mid) || !deps.get(mid)?.has(source)) continue;
        weight++;
        if (!via.length) via.push(mid, source);
      }
    }
    weights.set(path, weight);
    const rule = watched(path, input.lines.get(path) ?? [], changed);
    if (coChanges || via.length || rule) candidates.push({ path, via, coChanges, together, rule });
  }
  const stable = (a: TestEvidence, b: TestEvidence) => compareText(a.path, b.path);
  const imports = candidates
    .filter((c) => c.via.length)
    .sort(
      (a, b) =>
        (weights.get(b.path) ?? 0) - (weights.get(a.path) ?? 0) ||
        (deps.get(a.path)?.size ?? 0) - (deps.get(b.path)?.size ?? 0) ||
        stable(a, b),
    );
  const history = candidates
    .filter((c) => c.coChanges)
    .sort((a, b) => b.coChanges - a.coChanges || stable(a, b));
  const rules = candidates.filter((c) => c.rule).sort(stable);
  // Each kind gets a turn. Corroborating signals occupy only one place.
  const picks = new Set<TestEvidence>();
  for (const group of [imports, history, rules]) {
    const first = group.find((c) => !picks.has(c));
    if (first) picks.add(first);
  }
  return {
    imports,
    history,
    rules,
    picks: [...new Set([...picks, ...imports, ...history, ...rules])].slice(0, 3),
  };
}
