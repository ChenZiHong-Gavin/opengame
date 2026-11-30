import { describe, expect, it } from 'vitest';
import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import type { LocalAgent } from '../../../shared/local-agents';
import { defaultEngineForRuntime, effectiveEngineForRuntime } from './runtimeDefaultEngine';

const agent = (id: string): LocalAgent => ({ id, installed: true, auth: 'signed-in', models: [] } as unknown as LocalAgent);

const bridge = (runnable: string[]): AgentRuntimeInfo => ({
  id: 'bridge-1',
  kind: 'local-bridge',
  name: 'Office Mac',
  status: 'online',
  agents: runnable.map(agent),
  runnableAgentIds: runnable,
});

describe('effectiveEngineForRuntime', () => {
  // The local machine can run Gemini (saved default) but the Bridge machine only has Codex.
  const localAgents = [agent('gemini')];
  const savedDefault = { agent: 'gemini', model: 'default' };

  it('falls back to an Agent the Bridge can run when no default runs there', () => {
    const runtime = bridge(['codex']);
    // The old auto-send gate only looked at this and saw nothing to wait for.
    expect(defaultEngineForRuntime(runtime, localAgents, savedDefault, 'claude')).toBeUndefined();
    // The engine the runtime effect switches to, which the auto-send gate now waits for.
    expect(effectiveEngineForRuntime(runtime, 'gemini', localAgents, savedDefault, 'claude', false)).toBe('codex');
  });

  it('keeps an engine the Bridge can run and applies the same fallback after a manual pick', () => {
    expect(effectiveEngineForRuntime(bridge(['codex', 'gemini']), 'gemini', localAgents, savedDefault, null, true)).toBe('gemini');
    expect(effectiveEngineForRuntime(bridge(['codex']), 'gemini', localAgents, savedDefault, null, true)).toBe('codex');
  });

  it('prefers the launching app\'s Agent when the Bridge runs it', () => {
    expect(effectiveEngineForRuntime(bridge(['codex', 'claude']), 'gemini', localAgents, savedDefault, 'claude', false)).toBe('claude');
  });
});
