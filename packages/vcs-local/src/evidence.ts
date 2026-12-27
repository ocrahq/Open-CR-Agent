import {
  type EvidenceInput,
  evidencePath,
  HISTORY_WINDOW,
  type ReviewPreview,
} from "@open-cr-agent/core/internal";
import { BlobReader } from "./blob-reader.js";
import { git, gitLines, hasBatchCommand } from "./git.js";

// A missing object in a partial clone cannot turn an optional local scan
// into a network request, including on Git versions before NO_LAZY_FETCH.
const localOnly = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" };
const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// Keep Git's C-locale whitespace except LF. A space class spanning lines
// can restart a long match at every blank line before one import.
const lineSpace = "[[:blank:]\r\v\f]";

// Only a fixed size limit on immutable inputs can suppress a later retry.
export class EvidenceLimitError extends Error {}

function lineCount(text: string) {
  let count = 1;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) count++;
  return count;
}

// Every command addresses the same immutable tree. Discard the entire sample
// on overflow rather than ranking a lexicographic prefix of a large repository.
export async function evidenceSnapshot(
  root: string,
  base: string,
  changes: ReviewPreview["lineChanges"] = [],
  excluded?: (path: string) => boolean,
): Promise<EvidenceInput> {
  if (!OBJECT_ID.test(base)) throw new Error("Expected a base object id");
  const until = Date.now() + 5000;
  let remaining = 8 * 1024 * 1024;
  function timeout() {
    const ms = until - Date.now();
    if (ms <= 0) throw new Error("Evidence timeout");
    return ms;
  }
  async function read(args: string[]) {
    const out = await git(args, {
      cwd: root,
      env: localOnly,
      truncateAt: remaining,
      timeoutMs: timeout(),
    });
    remaining -= Buffer.byteLength(out);
    if (remaining < 4) {
      // History can change if the checkout deepens between scans.
      if (args[0] === "log") throw new Error("Evidence history limit");
      throw new EvidenceLimitError("Evidence limit");
    }
    return out;
  }
  const tree = await read(["ls-tree", "-rlz", "--full-tree", "--end-of-options", base]);
  const files: string[] = [];
  const sizes = new Map<string, number>();
  let size = 0;
  for (const entry of tree.split("\0")) {
    const match = /^100(?:644|755) blob [0-9a-f]+ +(\d+)\t(.+\.[cm]?[jt]sx?)$/i.exec(entry);
    const path = match?.[2];
    if (!path || !evidencePath(path) || excluded?.(path)) continue;
    const bytes = Number(match?.[1]);
    size += bytes;
    files.push(path);
    sizes.set(path, bytes);
    if (size > 32 * 1024 * 1024 || files.length > 3000)
      throw new EvidenceLimitError("Tree too large");
  }
  let needsCounts = false;
  const lines = new Map<string, string[]>();
  for (let i = 0; i < files.length; i += 100) {
    const batch = files.slice(i, i + 100);
    const paths = new Set(batch);
    const state = await gitLines(
      [
        "--literal-pathspecs",
        "grep",
        "--no-textconv",
        "-I",
        "-z",
        "-E",
        "-e",
        `^${lineSpace}*(import|export|\\}${lineSpace}*from)|import[.]meta[.]glob|join\\(root,|readdirSync\\(|src[.]split`,
        base,
        "--",
        ...batch,
      ],
      {
        cwd: root,
        env: localOnly,
        timeoutMs: timeout(),
        okExitCodes: [0, 1],
        // A UTF-16 code unit occupies at most three UTF-8 bytes.
        maxLineBytes: 4096 * 3,
        skipLongLines: true,
        acceptBytes(bytes) {
          remaining -= bytes;
          return remaining >= 4;
        },
      },
      (row) => {
        if (row.length > 4096 || !row.startsWith(`${base}:`)) return true;
        const separator = row.indexOf("\0");
        if (separator < 0) return true;
        const path = row.slice(base.length + 1, separator);
        if (!paths.has(path)) return true;
        const line = row.slice(separator + 1);
        needsCounts ||= line.includes("src.split");
        // Literal specifiers and rule globs need a quote. readdirSync is
        // the only unquoted token consulted by the directory rule.
        if (!/['"]|readdirSync\(/.test(line)) return true;
        const list = lines.get(path) ?? [];
        list.push(line);
        lines.set(path, list);
        return true;
      },
    );
    if (state !== "ended") throw new EvidenceLimitError("Evidence limit");
  }
  const projected = new Map<string, number>();
  if (needsCounts) {
    const batch =
      changes.length > 1 && (await hasBatchCommand(root))
        ? new BlobReader(root, { until, env: localOnly })
        : undefined;
    async function original(name: string) {
      if (!batch) return read(["cat-file", "blob", "--end-of-options", name]);
      if (Date.now() >= until) throw new Error("Evidence timeout");
      const file = await batch.read(name, remaining);
      if (!file) throw new Error("Evidence unavailable");
      if ("tooLarge" in file) throw new EvidenceLimitError("Evidence limit");
      remaining -= Buffer.byteLength(file.text);
      if (remaining < 4) throw new EvidenceLimitError("Evidence limit");
      return file.text;
    }
    for (const { path, before, delta } of changes) {
      if (!evidencePath(path)) continue;
      let count = 1;
      if (before !== null) {
        const bytes = sizes.get(before);
        if (bytes === undefined) continue;
        if (remaining - bytes < 4) throw new EvidenceLimitError("Evidence limit");
        count = lineCount(await original(`${base}:${before}`));
      }
      projected.set(path, Math.max(0, count + delta));
    }
  }
  const log = await read([
    "log",
    "--first-parent",
    "--no-show-signature",
    `-${HISTORY_WINDOW}`,
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--format=%x00%H:%P",
    "--name-status",
    "-z",
    "--end-of-options",
    base,
    "--",
  ]);
  const history: EvidenceInput["history"] = [];
  // Empty commits still age the last shared edit. Only a status slot can
  // begin a commit, even when a filename looks like a hash.
  const fields = log.split("\0");
  for (let i = 0; i + 1 < fields.length; ) {
    if (fields[i++] !== "") throw new Error("Incomplete history");
    const header = fields[i++] ?? "";
    const id = header.slice(0, base.length);
    if (!/^[0-9a-f]+$/.test(id) || header[base.length] !== ":")
      throw new Error("Incomplete history");
    // Git reports a shallow tip as a root that added the entire tree.
    // Inspect the raw header only at an apparent root. Real roots have
    // no parent line. Never fetch missing objects to deepen the clone.
    if (header.endsWith(":")) {
      const raw = await git(["cat-file", "commit", id], {
        cwd: root,
        env: localOnly,
        truncateAt: 192,
        timeoutMs: timeout(),
      });
      if (/^tree [a-f0-9]+\nparent /.test(raw)) break;
      if (!/^tree [a-f0-9]+\nauthor /.test(raw)) throw new Error("Incomplete history");
    }
    const changed: string[] = [],
      removed: string[] = [];
    while (fields[i]) {
      const status = fields[i++]?.trim();
      const path = fields[i++];
      if (!path) throw new Error("Incomplete history");
      if (status === "D" || status === "T") removed.push(path);
      if (status !== "D") changed.push(path);
    }
    history.push({ changed, removed });
  }
  return { files, lines, projected, history: history.reverse() };
}

// A platform review uses LocalGitAdapter's range, from the merge base to
// the head. Comparing the tips can hide an edit made on both branches.
// Without a single visible merge base the optional scan must not guess.
export async function evidenceDiff(root: string, target: string, head: string) {
  if (!OBJECT_ID.test(target) || !OBJECT_ID.test(head)) return;
  const budget = 3000;
  const until = Date.now() + budget;
  const base = (
    await git(["merge-base", "--all", target, head], {
      cwd: root,
      env: localOnly,
      okExitCodes: [0, 1],
      truncateAt: 256,
      timeoutMs: budget,
    })
  ).trim();
  const timeoutMs = until - Date.now();
  if (!OBJECT_ID.test(base) || timeoutMs <= 0) return;
  // Disable renames so both names are excluded from the unchanged inventory.
  const cap = 65536;
  const text = await git(
    [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      "--numstat",
      "-z",
      "--end-of-options",
      base,
      head,
      "--",
    ],
    { cwd: root, env: localOnly, truncateAt: cap, timeoutMs },
  );
  if (Buffer.byteLength(text) >= cap - 4) throw new EvidenceLimitError("Diff too large");
  if (!text.endsWith("\0")) return;
  const rows = text.slice(0, -1).split("\0");
  if (rows.length > 30) throw new EvidenceLimitError("Diff too large");
  const changes = [];
  for (const row of rows) {
    const [a, d, path, ...rest] = row.split("\t");
    if (!path || rest.length || !a || !d || !/^\d+$/.test(a) || !/^\d+$/.test(d)) return;
    changes.push({ path, before: path, delta: Number(a) - Number(d) });
  }
  return { base, changes };
}
