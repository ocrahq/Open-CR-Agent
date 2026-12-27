import { posix } from "node:path";
import { compareText } from "../text.js";
import { isAllowed } from "./context.js";
import { observeTests, sourcePath, type TestRecord, testPattern } from "./test-history.js";

export const HISTORY_WINDOW = 100;
export interface EvidenceInput {
  projected?: Map<string, number>;
  files: string[];
  lines: Map<string, string[]>;
  history: { changed: string[]; removed: string[] }[];
}
export interface TestEvidence {
  path: string;
  via: string[];
  coChanges: number;
  lastSharedAgo?: number;
  pressure?: { path: string; lines: number; limit: number };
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

// Snapshot lines are sparse. Only accept a rule token before the first quote
// or comment on its line. Fixture strings can contain an entire fake test.
function codeMatch(line: string, pattern: RegExp) {
  const match = pattern.exec(line);
  if (!match || /['"`/]|^\s*\*/.test(line.slice(0, match.index))) return;
  return match;
}

// Deliberately narrow: never compile a pattern supplied by a repository.
function watched(
  path: string,
  lines: string[],
  changed: string[],
  projected: Map<string, number> | undefined,
): Pick<TestEvidence, "rule" | "pressure"> {
  for (const line of lines) {
    const glob = codeMatch(
      line,
      /import\.meta\.glob(?:<[^>]+>)?\(["']\.\/\*\*\/\*\.\{([a-z,]+)\}["']/,
    );
    if (glob?.[1]) {
      const extensions = glob[1].split(",");
      const dir = posix.dirname(path);
      const matches = changed.filter(
        (p) =>
          (dir === "." || p.startsWith(`${dir}/`)) &&
          extensions.includes(posix.extname(p).slice(1)),
      );
      if (!matches.length) continue;
      const rule = `${dir}/**/*.{${glob[1]}}`;
      const cap = lines
        .map((l) => codeMatch(l, /\bsrc\.split\("\\n"\)\.length\s*>\s*([1-9]\d{0,6})\b/)?.[1])
        .find(Boolean);
      if (cap && projected) {
        const limit = Number(cap);
        const nearest = matches
          .map((p) => ({ path: p, lines: projected.get(p) ?? -1, limit }))
          .sort((a, b) => b.lines - a.lines || compareText(a.path, b.path))[0];
        if (nearest && nearest.lines >= 0) return { rule, pressure: nearest };
      }
      return { rule };
    }
    const folder = codeMatch(line, /\bjoin\(root,\s*["']([.\w-]+)["']\)/)?.[1];
    if (
      folder &&
      changed.some((p) => p.startsWith(`${folder}/`)) &&
      lines.some((l) => codeMatch(l, /\breaddirSync\(/))
    )
      return { rule: `${folder}/` };
  }
  return { rule: null };
}

export function testEvidence(input: EvidenceInput, selected: string[], exclude: string[]) {
  const files = new Set(input.files.filter(evidencePath));
  const changed = selected.filter(evidencePath);
  const blocked = new Set([...exclude, ...changed]);
  const sources = [...new Set(changed.filter(sourcePath))].sort(compareText);
  const tests = new Map<string, TestRecord>();
  const window = input.history.slice(-HISTORY_WINDOW);
  window.forEach(({ changed: paths, removed }, order) => {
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
    const hint = watched(path, input.lines.get(path) ?? [], changed, input.projected);
    const last = tests.get(path)?.last;
    const age = window.length - 1 - Math.max(...together.map((p) => last?.get(p) ?? -1));
    if (coChanges || via.length || hint.rule)
      candidates.push({
        path,
        via,
        coChanges,
        together,
        ...hint,
        ...(coChanges ? { lastSharedAgo: age } : {}),
      });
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
    .sort(
      (a, b) =>
        b.coChanges - a.coChanges ||
        (a.lastSharedAgo ?? 0) - (b.lastSharedAgo ?? 0) ||
        stable(a, b),
    );
  const rules = candidates.filter((c) => c.rule).sort(stable);
  // A directory-wide size check earns a seat only near its own limit.
  // Unknown rules retain a turn. An actual crossing outranks proximity.
  const active = rules.filter((c) => !c.pressure || c.pressure.lines * 10 >= c.pressure.limit * 9);
  const ratio = (c: TestEvidence) => (c.pressure ? c.pressure.lines / c.pressure.limit : 0);
  active.sort((a, b) => ratio(b) - ratio(a) || stable(a, b));
  const picks = new Set<TestEvidence>();
  const covered = new Set<string>();
  for (const group of [imports, history, active]) {
    const remaining = group.filter((c) => !picks.has(c));
    const first =
      group === history
        ? (remaining.find((c) => c.together.some((p) => !covered.has(p))) ?? remaining[0])
        : remaining[0];
    if (first) {
      picks.add(first);
      for (const p of [...first.via, ...first.together]) covered.add(p);
    }
  }
  return {
    imports,
    history,
    rules,
    picks: [...new Set([...picks, ...imports, ...history, ...active])].slice(0, 3),
  };
}
