import {
  type EvidenceInput,
  evidencePath,
  HISTORY_WINDOW,
  type ReviewPreview,
} from "@open-cr-agent/core/internal";
import { git } from "./git.js";

// Every command addresses the same immutable tree. Discard the entire sample
// on overflow rather than ranking a lexicographic prefix of a large repository.
export async function evidenceSnapshot(
  root: string,
  base: string,
  changes: ReviewPreview["lineChanges"] = [],
): Promise<EvidenceInput> {
  if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(base)) throw new Error("Expected a base object id");
  const until = Date.now() + 5000;
  let remaining = 8 * 1024 * 1024;
  async function read(args: string[], okExitCodes = [0]) {
    const timeoutMs = until - Date.now();
    if (timeoutMs <= 0) throw new Error("Evidence timeout");
    const out = await git(args, { cwd: root, truncateAt: remaining, timeoutMs, okExitCodes });
    remaining -= Buffer.byteLength(out);
    if (remaining < 4) throw new Error("Evidence limit");
    return out;
  }
  const tree = await read(["ls-tree", "-rlz", "--full-tree", "--end-of-options", base]);
  const files: string[] = [];
  let size = 0;
  for (const entry of tree.split("\0")) {
    const match = /^100(?:644|755) blob [0-9a-f]+ +(\d+)\t(.+\.[cm]?[jt]sx?)$/i.exec(entry);
    const path = match?.[2];
    if (!path || !evidencePath(path)) continue;
    size += Number(match?.[1]);
    files.push(path);
  }
  if (size > 32 * 1024 * 1024 || files.length > 3000) throw new Error("Tree too large");
  const lines = new Map<string, string[]>();
  for (let i = 0; i < files.length; i += 100) {
    const batch = files.slice(i, i + 100);
    const out = await read(
      [
        "--literal-pathspecs",
        "grep",
        "--no-textconv",
        "-I",
        "-z",
        "-E",
        "-e",
        "^[[:space:]]*(import|export|\\}[[:space:]]*from)|import[.]meta[.]glob|join\\(root,|readdirSync\\(|src[.]split",
        base,
        "--",
        ...batch,
      ],
      [0, 1],
    );
    for (const row of out.split("\n")) {
      const separator = row.indexOf("\0");
      if (separator < 0 || !row.startsWith(`${base}:`) || row.length > 4096) continue;
      const path = row.slice(base.length + 1, separator);
      if (!batch.includes(path)) continue;
      const list = lines.get(path) ?? [];
      list.push(row.slice(separator + 1));
      lines.set(path, list);
    }
  }
  const projected = new Map<string, number>();
  if ([...lines.values()].some((rows) => rows.some((l) => l.includes("src.split")))) {
    for (const { path, before, delta } of changes) {
      if (!evidencePath(path) || (before !== null && !files.includes(before))) continue;
      const count =
        before === null
          ? 1
          : (await read(["cat-file", "blob", "--end-of-options", `${base}:${before}`])).split("\n")
              .length;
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
    "--format=%x00%H",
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
    if (fields[i++] !== "" || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(fields[i++] ?? ""))
      throw new Error("Incomplete history");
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

// Both ends must be immutable, available locally and match the reviewed PR.
// Disable renames so both names are excluded from the unchanged inventory.
export async function evidenceDiff(root: string, base: string, head: string) {
  if (![base, head].every((s) => /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(s))) return;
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
    { cwd: root, truncateAt: cap, timeoutMs: 3000 },
  );
  if (Buffer.byteLength(text) >= cap - 4 || !text.endsWith("\0")) return;
  const rows = text.slice(0, -1).split("\0");
  if (rows.length > 30) return;
  const changes = [];
  for (const row of rows) {
    const [a, d, path, ...rest] = row.split("\t");
    if (!path || rest.length || !a || !d || !/^\d+$/.test(a) || !/^\d+$/.test(d)) return;
    changes.push({ path, before: path, delta: Number(a) - Number(d) });
  }
  return changes;
}
