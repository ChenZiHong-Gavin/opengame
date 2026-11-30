import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { hostAppAgents, pickDefaultAgent } from '../../../shared/host-default-agent';
import type { AgentChoice, LocalAgent } from '../../../shared/local-agents';

/**
 * The Agent a new conversation should use on one runtime when the user has not picked one: the
 * shared default pick when it runs there, else the saved default, else the launching app's Agent.
 */
export function defaultEngineForRuntime(
  runtime: AgentRuntimeInfo,
  agents: LocalAgent[],
  savedDefault: AgentChoice | null,
  hostAgent: string | null,
): string | undefined {
  const runnableHere = (engine: string | undefined) => (engine && runtime.runnableAgentIds.includes(engine) ? engine : undefined);
  return runnableHere(pickDefaultAgent(agents, savedDefault, hostAgent)?.agent.id)
    ?? runnableHere(savedDefault?.agent)
    ?? (hostAgent ? hostAppAgents[hostAgent]?.engines.find(engine => runnableHere(engine)) : undefined);
}

/**
 * The engine a Bridge or hosted runtime ends up with for a new conversation: the automatic default
 * (unless the user picked one), else the current engine when this runtime can run it, else the
 * first Agent it can run. The selection effect applies it and the auto-send gate waits for it, so
 * a queued turn never leaves with an engine the runtime cannot start.
 */
export function effectiveEngineForRuntime(
  runtime: AgentRuntimeInfo,
  currentEngine: string,
  agents: LocalAgent[],
  savedDefault: AgentChoice | null,
  hostAgent: string | null,
  userPicked: boolean,
): string | undefined {
  const automatic = userPicked ? undefined : defaultEngineForRuntime(runtime, agents, savedDefault, hostAgent);
  if (automatic) return automatic;
  if (runtime.runnableAgentIds.includes(currentEngine)) return currentEngine;
  return runtime.runnableAgentIds[0] ?? runtime.agents[0]?.id;
}
