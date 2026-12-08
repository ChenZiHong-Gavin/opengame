// Server-side helper for resolving OpenGame's hosted R2 feed URLs with offline switches and test isolation.
import { normalizeSafePublicHttpsUrl } from './trend-board-feed.ts';

const REMOTE_FEED_OFF_VALUES = new Set(['off', 'local', 'none', '0', 'false']);
const TRUTHY_FLAG_VALUES = new Set(['1', 'true', 'yes', 'on']);

export interface RemoteFeedResolveOptions {
  env?: NodeJS.ProcessEnv;
  execArgv?: readonly string[];
}

/** Whether the current Node process runs inside an automated test runner (node:test or Vitest). */
export function isAutomatedTestRuntime(
  env: NodeJS.ProcessEnv = process.env,
  execArgv: readonly string[] = process.execArgv,
): boolean {
  return Boolean(
    env.NODE_TEST_CONTEXT
    || env.VITEST
    || execArgv.includes('--test'),
  );
}

/**
 * Resolve a hosted feed URL from its env override or the default R2 CDN URL.
 * Automated tests default to local-only snapshots unless the env var is explicitly configured,
 * and operators can force local-only mode with `OPENGAME_FEEDS_OFFLINE=1` or `<ENV>=off`.
 */
export function resolveRemoteFeedUrl(
  envVarName: string,
  defaultUrl: string,
  options?: RemoteFeedResolveOptions,
): string {
  const env = options?.env ?? process.env;
  const execArgv = options?.execArgv ?? process.execArgv;
  const offlineFlag = env.OPENGAME_FEEDS_OFFLINE?.trim().toLowerCase() ?? '';
  if (TRUTHY_FLAG_VALUES.has(offlineFlag)) {
    return '';
  }
  const explicit = env[envVarName]?.trim();
  if (explicit) {
    if (REMOTE_FEED_OFF_VALUES.has(explicit.toLowerCase())) return '';
    return normalizeSafePublicHttpsUrl(explicit) ?? '';
  }
  if (isAutomatedTestRuntime(env, execArgv)) {
    return '';
  }
  return normalizeSafePublicHttpsUrl(defaultUrl) ?? '';
}
