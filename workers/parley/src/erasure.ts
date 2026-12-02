import { getAgentByName } from "agents";

import type { ParleyConversationAgent } from "./conversation-agent";
import type { ParleyInboxAgent } from "./inbox-agent";
import type { Erasure } from "./protocol";
import type { Env } from "./room-agent";
import type { ParleySphereAgent } from "./sphere-agent";

// One subrequest per sphere, conversation and the inbox: each sphere reaches
// its own rooms. Every step repeats harmlessly, so Django retries the whole
// erasure on an error.
export async function erase(env: Env, erasure: Erasure): Promise<void> {
  const steps = [
    (async () =>
      (await getAgentByName<Env, ParleyInboxAgent>(env.ParleyInboxAgent, erasure.sub)).erase())(),
    ...erasure.spheres.map(async (sphere) =>
      (await getAgentByName<Env, ParleySphereAgent>(env.ParleySphereAgent, sphere)).erase(
        erasure.sub,
      ),
    ),
    ...erasure.conversations.map(async (conversation) =>
      (
        await getAgentByName<Env, ParleyConversationAgent>(
          env.ParleyConversationAgent,
          conversation,
        )
      ).erase(erasure.sub),
    ),
  ];
  const results = await Promise.allSettled(steps);
  const failed = results.filter((result) => result.status === "rejected");
  if (failed.length > 0) {
    for (const failure of failed) console.error("parley: erasure step failed", failure.reason);
    throw new Error(`Erasure finished ${steps.length - failed.length} of ${steps.length} steps`);
  }
}
