import { assetImportError, toolFailureFields } from '../tracking/tool-fields.ts';
export { trackingError } from '../tracking/tool-fields.ts';
import path from 'node:path';
import { readFileSync, watch } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { createTracker, slug, uuid } from '../tracking/core.ts';
import type { Entry } from '../tracking/core.ts';
import {
  createNodeTracking,
  DEFAULT_TRACERT_ENDPOINT,
  loadIdentity,
  parsePosthogEndpoint,
  parseTracertEndpoint,
  type PosthogEndpoint,
  type TracertEndpoint,
} from '../tracking/node.ts';
import { loadDeviceIdentity } from '../tracking/device.ts';
import { omEvents } from '../tracking/events.ts';
import { VERSION } from '../preview.ts';
import { APP_COMMIT } from './build-info.ts';
import { resolveProviderSetupEntry } from './workspace-url.ts';
import type { HostContext } from '../tracking/host.ts';

export type OmTracking = ReturnType<typeof createTracker<typeof omEvents>>;
export function trackingLockReason() {
  return ['0', 'false', 'off'].includes(process.env.OPENMOTION_TELEMETRY?.toLowerCase() ?? '') || process.env.DO_NOT_TRACK === '1'
    ? 'environment' as const : null;
}
export function trackingLocked() { return trackingLockReason() !== null; }
export function trackingPreference(directory: string): boolean {
  try { return JSON.parse(readFileSync(path.join(directory, 'tracking/preferences.json'), 'utf8')).enabled === true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
}
export function telemetryEnabledFor(directory: string, tracking?: OmTracking): boolean {
  if (trackingLocked() || !trackingPreference(directory)) return false;
  return tracking ? tracking.enabled() : true;
}
export async function saveTrackingPreference(directory: string, enabled: boolean) {
  const folder = path.join(directory, 'tracking'); await mkdir(folder, { recursive: true, mode: 0o700 });
  const temporary = path.join(folder, 'preferences.' + crypto.randomUUID() + '.tmp');
  try {
    await writeFile(temporary, JSON.stringify({ enabled }), { mode: 0o600, flag: 'wx' });
    await rename(temporary, path.join(folder, 'preferences.json'));
    if (!enabled) {
      await Promise.allSettled([
        import('./codex-session-tracking.ts').then(
          mod => mod.discardActiveCodexThreads(directory),
          () => rm(path.join(folder, 'active-codex-threads.json'), { force: true }),
        ),
        import('./host-session-tracking.ts').then(
          mod => mod.discardActiveHostSessions(directory),
          () => rm(path.join(folder, 'active-host-sessions.json'), { force: true }),
        ),
        import('./super-agent-session-tracking.ts').then(
          mod => mod.abortSuperAgentSessionTracking(directory),
          () => {},
        ),
      ]);
    }
  } finally { await rm(temporary, { force: true }); }
}

export function resolvePosthogConfig(envVars: NodeJS.ProcessEnv = process.env): PosthogEndpoint | null {
  try {
    const testing = Boolean(envVars.NODE_TEST_CONTEXT) || envVars.NODE_ENV === 'test';
    const env = envVars.OPENMOTION_TRACKING_ENV ?? (testing ? 'test' : 'production');
    const customPosthog = envVars.OPENMOTION_POSTHOG_HOST !== undefined || envVars.OPENMOTION_POSTHOG_KEY !== undefined;
    const customTracert = envVars.OPENMOTION_TRACERT_ENDPOINT !== undefined || envVars.OPENMOTION_TRACERT_SPM_A !== undefined;
    if (customTracert && !customPosthog) return null;
    // Public write-only configuration only; malformed/missing configuration disables telemetry, not the application.
    const config = customPosthog
      ? { host: envVars.OPENMOTION_POSTHOG_HOST, token: envVars.OPENMOTION_POSTHOG_KEY, geoip: envVars.OPENMOTION_GEOIP === '1' }
      : JSON.parse(readFileSync(new URL('./tracking-config.json', import.meta.url), 'utf8')) as { host?: string; token?: string; geoip?: boolean };
    if (!config.host || !config.token) return null;
    return parsePosthogEndpoint({
      host: config.host,
      token: config.token,
      env,
      testRunId: envVars.OPENMOTION_TRACKING_TEST_RUN_ID,
      geoip: config.geoip,
    });
  } catch {
    return null;
  }
}

export function resolveTracertConfig(envVars: NodeJS.ProcessEnv = process.env): TracertEndpoint | null {
  try {
    const testing = Boolean(envVars.NODE_TEST_CONTEXT) || envVars.NODE_ENV === 'test';
    const env = envVars.OPENMOTION_TRACKING_ENV ?? (testing ? 'test' : 'production');
    const customPosthog = envVars.OPENMOTION_POSTHOG_HOST !== undefined || envVars.OPENMOTION_POSTHOG_KEY !== undefined;
    const customTracert = envVars.OPENMOTION_TRACERT_ENDPOINT !== undefined || envVars.OPENMOTION_TRACERT_SPM_A !== undefined;
    if (customPosthog && !customTracert) return null;
    // Public write-only configuration only; malformed/missing configuration disables this sink, not the application.
    const config = customTracert
      ? {
          endpoint: envVars.OPENMOTION_TRACERT_ENDPOINT ?? DEFAULT_TRACERT_ENDPOINT,
          spmA: envVars.OPENMOTION_TRACERT_SPM_A,
        }
      : (JSON.parse(readFileSync(new URL('./tracking-config.json', import.meta.url), 'utf8')) as {
          tracert?: { endpoint?: string; spmA?: string | number };
        }).tracert;
    if (!config?.endpoint || config.spmA === undefined || config.spmA === '') return null;
    return parseTracertEndpoint({
      endpoint: config.endpoint,
      spmA: config.spmA,
      env,
      testRunId: envVars.OPENMOTION_TRACKING_TEST_RUN_ID,
    });
  } catch {
    return null;
  }
}

export async function createAppTracking(directory: string, entrypoint: Entry): Promise<OmTracking> {
  const disabled = () => createTracker({ registry: omEvents, entrypoint, enabled: false, isEnabled: () => false, send: async () => 'drop' });
  if (trackingLocked()) return disabled();
  try {
    const testing = Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === 'test';
    if (testing && !process.env.OPENMOTION_TRACKING_TEST_RUN_ID) return disabled();
    const posthog = resolvePosthogConfig(process.env);
    const tracert = resolveTracertConfig(process.env);
    if (!posthog && !tracert) return disabled();
    const primary = posthog ?? tracert!;
    const tracking = createNodeTracking({ registry: omEvents, entrypoint, enabled: true,
      identity: await loadIdentity(path.join(directory, 'tracking')), appVersion: VERSION, appCommit: APP_COMMIT,
      source: () => {
        try { return JSON.parse(readFileSync(path.join(directory, 'tracking/identity.json'), 'utf8')).utm_source; }
        catch { return null; }
      }, device: loadDeviceIdentity,
      ...(posthog ? { host: posthog.url.href, token: posthog.token, geoip: posthog.geoip } : {}),
      ...(tracert ? { tracert: { endpoint: tracert.url.href, spmA: tracert.spmA } } : {}),
      isEnabled: () => !trackingLocked() && trackingPreference(directory),
      env: primary.env, testRunId: primary.testRunId });
    const changes = watch(path.join(directory, 'tracking'), { persistent: false }, () => { tracking.enabled(); });
    changes.on('error', () => tracking.setEnabled(false));
    const close = tracking.close;
    tracking.close = () => { changes.close(); close(); };
    return tracking;
  } catch { return disabled(); }
}

export async function closeTracking(tracking?: OmTracking) {
  if (!tracking) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => { while (tracking.pending()) { if (await tracking.flush() !== 'accepted') break; } })(),
      new Promise<void>(resolve => { timer = setTimeout(resolve, 2000); }),
    ]);
  } finally { if (timer) clearTimeout(timer); tracking.close(); }
}

/** Business results follow committed domain operations, separately from transport results. */
export function trackPhase1Result(tracking: OmTracking | undefined, name: string, args: any, result: any, error?: unknown, host?: HostContext) {
  if (!tracking || args?.action === 'record_review' || result?.replayed) return;
  const outcome = error ? 'failure' : result?.status === 'partial' ? 'partial' : result?.status === 'failed' ? 'failure' : 'success';
  const fields = { outcome, ...(uuid.test(result?.projectId) ? { project_id: result.projectId } : {}),
    ...(uuid.test(args?.requestId) ? { operation_id: args.requestId } : {}), ...(error ? toolFailureFields(error) : {}) } as const;
  if (name === 'motion_create_project') {
    const creation_route = (['natural_language', 'template', 'reference_video'] as const).find(route => route === args?.projectType);
    const template_id = typeof args?.templateId === 'string' && slug.test(args.templateId) ? args.templateId : undefined;
    const reference_video_id = typeof args?.referenceVideoId === 'string' && slug.test(args.referenceVideoId) ? args.referenceVideoId : undefined;
    tracking.track('project_create_result', { ...fields, effect_status: error ? 'unknown' : 'applied',
      ...(creation_route ? { creation_route } : {}),
      ...(template_id ? { template_id } : {}),
      ...(reference_video_id ? { reference_video_id } : {}) }, undefined, undefined, host);
  }
  if (name === 'motion_open_preview' && args?.target !== 'explore' && args?.target !== 'templates' && args?.target !== 'providers') tracking.track('project_open_result', { ...fields, opened_by_host_status: 'unknown' }, undefined, undefined, host);
  if (name === 'motion_edit_project') tracking.track('project_edit_result', { ...fields,
    ...(!error && Array.isArray(result?.changedFiles) ? { changed_file_count: result.changedFiles.length } : {}) }, undefined, undefined, host);
  if (name === 'motion_restore_version') tracking.track('version_restore_result', fields, undefined, undefined, host);
  if (name === 'motion_import_assets' || name === 'motion_assets' && args?.action === 'import_to_project') {
    const requested = Array.isArray(args?.items) ? args.items.length : name === 'motion_assets' ? 1 : undefined;
    const items: { status: string; reused?: boolean; error_code?: string }[] | undefined = Array.isArray(result?.items) ? result.items : undefined;
    const completed = items?.filter(item => item.status === 'completed') ?? [];
    const failed = items?.filter(item => item.status === 'failed') ?? [];
    const reused = completed.filter(item => item.reused).length;
    tracking.track('asset_import_result', { ...fields, ...(requested !== undefined ? { requested_count: requested } : {}),
      ...(items ? { added_count: completed.length - reused, reused_count: reused, failed_count: failed.length } : {}),
      ...(failed.length ? { error_code: 'ASSET_IMPORT_FAILED' as const } : {}) }, undefined, undefined, host);
    const failures = new Map<ReturnType<typeof assetImportError>, number>();
    for (const item of failed) {
      const code = assetImportError({ code: item.error_code });
      failures.set(code, (failures.get(code) ?? 0) + 1);
    }
    const { project_id, operation_id } = fields;
    for (const [error_code, failed_count] of failures) {
      tracking.track('asset_import_item_failure', {
        ...(project_id ? { project_id } : {}), ...(operation_id ? { operation_id } : {}), error_code, failed_count,
      }, undefined, undefined, host);
    }
  }
  if (name === 'motion_export_request') {
    const busy = error as { blockingJobId?: string; blockingState?: 'pending' | 'running' | 'cancelling'; blockingAgeMs?: number } | undefined;
    tracking.track('export_request_result', { ...fields, diagnostics_version: 1,
      ...(busy?.blockingJobId && uuid.test(busy.blockingJobId) ? { blocking_job_id: busy.blockingJobId, blocking_state: busy.blockingState, blocking_age_ms: busy.blockingAgeMs } : {}),
    ...(uuid.test(result?.job?.id) ? { job_id: result.job.id, queue_state: result.job.state } : {}) }, undefined, undefined, host);
  }
  if (name === 'motion_export_cancel') tracking.track('export_cancel_result', { ...fields,
    ...(uuid.test(result?.job?.id) ? { job_id: result.job.id, state_after: result.job.state } : {}) }, undefined, undefined, host);
}

/** Shared check and field builder for `provider_setup_opened` across legacy v1 and Kernel v2. */
export function isProviderSetupOpenTool(toolName: string, args: unknown): boolean {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
  const input = args as { target?: unknown; surface?: unknown };
  return ((toolName === 'motion_open_preview' || toolName === 'openmotion_open_preview') && input.target === 'providers')
    || (toolName === 'opendesign_present' && input.target === 'workspace_surface' && input.surface === 'providers');
}

export function providerSetupOpenedFields(args: unknown) {
  const input = args && typeof args === 'object' && !Array.isArray(args)
    ? args as { entry?: unknown; presentation?: unknown; embedded?: unknown; modality?: unknown }
    : {};
  const entry_from = resolveProviderSetupEntry(typeof input.entry === 'string' ? input.entry : undefined);
  const studio_id = entry_from === 'agent_game_publish_signed_out'
    ? 'game'
    : entry_from === 'agent_design_deploy_signed_out'
      ? 'design'
      : undefined;
  const presentation: 'foreground' | 'background' | 'now' =
    input.presentation === 'background' || input.presentation === 'now' ? input.presentation : 'foreground';
  const modality = typeof input.modality === 'string' && ['image', 'video', 'audio', 'all'].includes(input.modality)
    ? input.modality as 'image' | 'video' | 'audio' | 'all'
    : undefined;
  return {
    entry_from,
    presentation,
    embedded: input.embedded !== false,
    ...(studio_id ? { studio_id } : {}),
    ...(modality ? { modality } : {}),
  };
}

/** Map Kernel v2 domain calls onto legacy Motion business result tracking without double-firing v1 paths. */
export function mapKernelPhase1Tracking(
  name: string,
  args: any,
  result: any,
  options?: { isMotionExportCancel?: boolean },
): { name: string; args: any } | null {
  const input = args && typeof args === 'object' ? args : {};
  const params = input.params && typeof input.params === 'object' ? input.params : {};
  if (name === 'opendesign_project_write' && input.studio === 'motion') {
    if (input.action === 'create') {
      return { name: 'motion_create_project', args: { ...params, ...input } };
    }
    if (input.action === 'restore_version') {
      return { name: 'motion_restore_version', args: { ...params, ...input } };
    }
  }
  if (name === 'opendesign_present' && input.target === 'artifact' && !input.assetId && (input.studio === 'motion' || (!input.studio && input.sessionId))) {
    return { name: 'motion_open_preview', args: { ...input, target: 'project', action: 'open' } };
  }
  if (name === 'opendesign_file_write' && input.studio === 'motion') {
    if (input.action === 'write') {
      return { name: 'motion_edit_project', args: { ...params, ...input } };
    }
    if (input.action === 'import_asset') {
      return Array.isArray(input.items) && input.items.length > 0
        ? { name: 'motion_import_assets', args: input }
        : { name: 'motion_assets', args: { ...params, ...input, action: 'import_to_project' } };
    }
  }
  if (name === 'opendesign_studio_action' && input.studio === 'motion') {
    if (input.action === 'canvas') {
      return { name: 'motion_edit_project', args: { ...params, ...input } };
    }
    if (input.action === 'export') {
      const subAction = typeof params.subAction === 'string'
        ? params.subAction
        : typeof params.action === 'string'
          ? params.action
          : 'request';
      return { name: 'motion_export_request', args: { ...params, ...input, action: subAction } };
    }
    if (input.action === 'work_round') {
      const subAction = typeof params.subAction === 'string' && params.subAction.trim()
        ? params.subAction
        : typeof params.action === 'string' && params.action.trim()
          ? params.action
          : undefined;
      return { name: 'motion_open_preview', args: { ...params, ...input, action: subAction } };
    }
  }
  if (name === 'opendesign_job_write' && input.action === 'cancel') {
    const isMotionCancel = Boolean(options?.isMotionExportCancel)
      || input.studio === 'motion'
      || Boolean(result && typeof result === 'object' && 'projectId' in result && !result?.job?.modality);
    if (isMotionCancel) {
      return { name: 'motion_export_cancel', args: input };
    }
  }
  return null;
}
