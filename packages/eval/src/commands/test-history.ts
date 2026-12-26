import { parseJson } from "@open-cr-agent/core";
import { readBoundedFile } from "@open-cr-agent/core/internal";
import { historySchema, replayTests } from "../test-history.js";
import type { Output } from "./options.js";

export async function testHistory(argv: string[], out: Output): Promise<number> {
  const [path] = argv;
  if (!path || argv.length !== 1) throw new Error("Expected test-history <events.json>");
  const input = await readBoundedFile(path, { maxBytes: 8 * 1024 * 1024, followLinks: false });
  const events = historySchema.safeParse(parseJson(input));
  if (!events.success) throw new Error("Invalid test history");
  out.write(`${JSON.stringify(replayTests(events.data))}\n`);
  return 0;
}
