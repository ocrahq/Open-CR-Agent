import { type EvidenceInput, evidencePath } from "@open-cr-agent/core/internal";
import { git } from "./git.js";

// Every command addresses the same immutable tree. Discard the entire sample
// on overflow rather than ranking a lexicographic prefix of a large repository.
export async function evidenceSnapshot(root: string, base: string): Promise<EvidenceInput> {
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
        "^[[:space:]]*(import|export|\\}[[:space:]]*from)|import[.]meta[.]glob|join\\(root,|readdirSync\\(",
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
  const log = await read([
    "log",
    "--first-parent",
    "--no-show-signature",
    "-100",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--format=%x00",
    "--name-status",
    "-z",
    "--end-of-options",
    base,
    "--",
  ]);
  const history: EvidenceInput["history"] = [];
  for (const record of log.split(/\0{2,}/)) {
    const fields = record.replace(/^\n/, "").split("\0");
    const changed: string[] = [],
      removed: string[] = [];
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const path = fields[i + 1];
      if (!path) continue;
      if (fields[i] === "D" || fields[i] === "T") removed.push(path);
      if (fields[i] !== "D") changed.push(path);
    }
    if (changed.length || removed.length) history.push({ changed, removed });
  }
  return { files, lines, history: history.reverse() };
}
