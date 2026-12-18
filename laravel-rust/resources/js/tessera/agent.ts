import { createAgent, registerTools } from "@ui-sdk/react/agent";

/**
 * WebMCP: the browser's own agent may read and use the Tessera controls on the page, through
 * the three tools `@ui-sdk/react/agent` registers on `document.modelContext` (`snapshot`,
 * `act`, `query`).
 *
 * SAFETY: a step on anything marked `data-agent-confirm` is refused and left to the person:
 * the agent here is one this site did not write. Tessera marks every `danger` button and the
 * whole of a `ConfirmDialog`; a page marks whatever else spends, sends or deletes.
 */
export function exposeToBrowserAgent(): () => void {
  return registerTools(createAgent(), { allow: (step) => !step.confirm });
}
