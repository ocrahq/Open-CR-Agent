import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { mendStateSchema } from "@open-cr-agent/cloud-contract";
import { errnoCode, isNotFound, shortHash } from "@open-cr-agent/core/internal";
import { z } from "zod";
import { ocraConfigDir } from "../../config/user-dir.js";
import { writePrivateFile } from "../../io/private-file.js";

// One file per watch in ~/.config/ocra/ship: which clone and change request
// it is for, which process holds it, and the rounds' state, so a watch
// started again goes on counting where the last one stopped. A ".stop" file
// beside it is ocra ship stop's word to the process that holds it.

const watchSchema = z.object({
  root: z.string(),
  number: z.number().int().positive(),
  label: z.string(),
  branch: z.string(),
  pid: z.number().int(),
  startedAt: z.number(),
  state: mendStateSchema.optional(),
});
export type Watch = z.infer<typeof watchSchema>;

type Env = Readonly<Record<string, string | undefined>>;

const dirOf = (env: Env) => join(ocraConfigDir(env), "ship");
const fileOf = (env: Env, root: string, number: number) =>
  join(dirOf(env), `${shortHash(root)}-${number}.json`);
const stopFileOf = (file: string) => `${file}.stop`;

// pid 0 marks a watch that ended; kill(0) would signal our own process group.
function alive(pid: number): boolean {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errnoCode(error) === "EPERM";
  }
}

async function read(file: string): Promise<Watch | undefined> {
  try {
    const parsed = watchSchema.safeParse(JSON.parse(await readFile(file, "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch (error) {
    if (isNotFound(error) || error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export interface HeldWatch {
  watch: Watch;
  keep(state: Watch["state"]): Promise<void>;
  stopAsked(): Promise<boolean>;
  end(): Promise<void>;
}

/** Holds the watch of one change request, or names the process that already does. */
export async function holdWatch(
  env: Env,
  start: Omit<Watch, "pid" | "state">,
): Promise<HeldWatch | { heldBy: number }> {
  await mkdir(dirOf(env), { recursive: true, mode: 0o700 });
  const file = fileOf(env, start.root, start.number);
  const before = await read(file);
  if (before && before.pid !== process.pid && alive(before.pid)) return { heldBy: before.pid };
  const stopFile = stopFileOf(file);
  await rm(stopFile, { force: true });
  let watch: Watch = {
    ...start,
    pid: process.pid,
    ...(before?.state ? { state: before.state } : {}),
  };
  await writePrivateFile(file, JSON.stringify(watch));
  return {
    watch,
    async keep(state) {
      watch = { ...watch, ...(state ? { state } : {}) };
      await writePrivateFile(file, JSON.stringify(watch));
    },
    stopAsked: () =>
      stat(stopFile).then(
        () => true,
        () => false,
      ),
    // The state stays, so the next ocra ship on this change request counts on.
    async end() {
      await rm(stopFile, { force: true });
      await writePrivateFile(file, JSON.stringify({ ...watch, pid: 0 }));
    },
  };
}

/** Asks the watch of this clone's change request to stop: `number`'s, else the branch's, else the only one. */
export async function askStop(
  env: Env,
  root: string,
  pick: { number?: number; branch?: string },
): Promise<Watch | "none" | "several"> {
  const prefix = `${shortHash(root)}-`;
  const names = await readdir(dirOf(env)).catch((error) => {
    if (isNotFound(error)) return [] as string[];
    throw error;
  });
  const running: { file: string; watch: Watch }[] = [];
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith(".json")) continue;
    const file = join(dirOf(env), name);
    const watch = await read(file);
    if (watch && alive(watch.pid)) running.push({ file, watch });
  }
  const chosen =
    pick.number !== undefined
      ? running.filter((r) => r.watch.number === pick.number)
      : running.some((r) => r.watch.branch === pick.branch)
        ? running.filter((r) => r.watch.branch === pick.branch)
        : running;
  const [only, ...more] = chosen;
  if (!only) return "none";
  if (more.length > 0) return "several";
  await writePrivateFile(stopFileOf(only.file), "");
  return only.watch;
}
