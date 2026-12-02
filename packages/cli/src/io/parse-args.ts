import { parseArgs as nodeParseArgs, type ParseArgsConfig } from "node:util";
import { UsageError } from "./usage-error.js";

/** node:util's parseArgs, with what it refuses said in the CLI's words as a UsageError. */
export function parseArgs<T extends ParseArgsConfig>(
  config: T,
): ReturnType<typeof nodeParseArgs<T>> {
  try {
    return nodeParseArgs(config);
  } catch (error) {
    throw plainly(error);
  }
}

// Node names the argument only inside its message, as the first quoted text
// (an option with a short name as "-h, --help").
function plainly(error: unknown): unknown {
  if (!(error instanceof Error) || !("code" in error)) return error;
  const named = /'([^']+)'/.exec(error.message)?.[1];
  if (named === undefined) return error;
  switch (error.code) {
    case "ERR_PARSE_ARGS_UNKNOWN_OPTION":
      return new UsageError(`Unknown option: ${named}`);
    case "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL":
      return new UsageError(`Unexpected argument: ${named}`);
    case "ERR_PARSE_ARGS_INVALID_OPTION_VALUE": {
      const option = named.match(/-{1,2}[\w-]+/g)?.at(-1) ?? named;
      if (error.message.includes("does not take"))
        return new UsageError(`${option} takes no value`);
      if (error.message.includes("ambiguous")) {
        return new UsageError(
          `${option} needs a value; write ${option}=<value> for one that starts with -`,
        );
      }
      return new UsageError(`${option} needs a value`);
    }
    default:
      return error;
  }
}
