import {
  errorMessage,
  type ReviewEvent,
  type ReviewOptions,
  type VcsAdapter,
} from "@open-cr-agent/core";
import type { ResolvedRun } from "./resolve-run.js";

type Post = NonNullable<VcsAdapter["publishEarly"]>;

// A finding the report is certain to carry is commented on while the run
// goes on (ADR-0089). The comment is the one the review would post at its
// end, so a run posts none early when its end could post another: a fix the
// run has yet to propose, or a limit on comments it has yet to rank for.
export class EarlyComments {
  private posting: Promise<void> = Promise.resolve();
  private readonly post: Post;
  private readonly agent: string | undefined;
  private readonly signal: AbortSignal;
  private readonly warn: (message: string) => void;

  private constructor(post: Post, agent: string | undefined, run: ResolvedRun) {
    this.post = post;
    this.agent = agent;
    this.signal = run.interrupt.signal;
    this.warn = run.warn;
  }

  static of(
    run: ResolvedRun,
    options: Pick<ReviewOptions, "inline" | "stages">,
    agent: string | undefined,
  ): EarlyComments | undefined {
    const { target, vcs } = run;
    if (!target.publish || target.platform === "local" || !vcs.publishEarly) return undefined;
    if (options.stages?.fixes || options.inline?.maxComments !== undefined) return undefined;
    const post: Post = (early) => vcs.publishEarly?.(early) ?? Promise.resolve({ warnings: [] });
    return new EarlyComments(post, agent, run);
  }

  onEvent(event: ReviewEvent): void {
    if (event.type !== "findings_verified" || event.settled.length === 0) return;
    const findings = event.kept.filter((f) => event.settled.includes(f.id));
    // One at a time: each is a notification, and the adapter remembers what
    // it posted only once the platform answered.
    this.posting = this.posting.then(async () => {
      if (this.signal.aborted) return;
      try {
        const { warnings } = await this.post({
          findings,
          ...(this.agent ? { agent: this.agent } : {}),
        });
        for (const warning of warnings) this.warn(warning);
      } catch (error) {
        this.warn(
          `could not comment on a confirmed finding before the review ended: ${errorMessage(error)}`,
        );
      }
    });
  }

  // Publishing waits for this, so it knows every comment already posted.
  posted(): Promise<void> {
    return this.posting;
  }
}
