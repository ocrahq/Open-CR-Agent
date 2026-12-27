import { focusRequestSchema, structuralSource } from "@open-cr-agent/cloud-contract";
import { CloudClient } from "./client.js";
import type { CloudDeps } from "./deps.js";
import type { CloudReview } from "./review.js";
import { sharedTests } from "./test-evidence.js";

// Only a suggestion index comes back. Never accept a path from the service.
export function firstPass(
  deps: CloudDeps,
  cloud: CloudReview,
  number: number,
  scope: Parameters<typeof sharedTests>[2],
) {
  return async ({
    baseSha,
    headSha,
    paths,
  }: {
    baseSha: string;
    headSha: string;
    paths: string[];
  }) => {
    const testEvidence = await sharedTests(
      {
        changeRequest: { baseSha, headSha },
        coverage: paths.map((path) => ({ path, status: "reviewed" })),
      },
      cloud.repository,
      scope,
      cloud,
    );
    if (!testEvidence?.suggestions.some(structuralSource)) return;
    const request = focusRequestSchema.safeParse({
      repository: cloud.repository,
      number,
      headSha,
      testEvidence,
    });
    if (!request.success) return;
    const reply = await new CloudClient(deps).reviewFocus(request.data);
    if (reply.kind !== "ok" || !reply.value.choice) return;
    const choice = reply.value.choice;
    const source = structuralSource(testEvidence.suggestions[choice.index]);
    if (!source || !paths.includes(source)) return;
    return {
      source,
      scheduled(from: number, tasks: number, slots: number) {
        cloud.schedule = { ...testEvidence, firstPass: { ...choice, from, tasks, slots } };
      },
    };
  };
}
