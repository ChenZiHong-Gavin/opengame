/**
 * Native Meshy API client for the `3d-asset` capability.
 *
 * Meshy is reached directly with the user's own key (`MESHY_API_KEY`), not through the
 * OpenDesign media gateway. Protocol reference: https://docs.meshy.ai/api/v2
 * (API v2: Text to 3D, Image to 3D, Multi-Image to 3D, Rigging, Animation, and the Tasks routes).
 *
 * This module owns only the Meshy wire protocol: environment configuration, request
 * payloads, task submission/polling, animation id resolution and GLB URL selection.
 * Orchestration, checkpoints, download, texture slimming and asset inspection stay in
 * `opendesign-3d.ts` so every 3D provider shares the same output contract.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { CapabilityScriptStage, CapabilityScriptTelemetryMeta } from './capability-scripts.ts';
import { isTransientNetworkError, parseRetryAfterMs, ProviderError, withErrorMeta, type Fetcher } from './network.ts';
import type { Cloud3dModelEntry } from './opendesign.ts';

export const MESHY_PROVIDER = 'meshy';
export const MESHY_DEFAULT_BASE_URL = 'https://api.meshy.ai';
export const DEFAULT_MESHY_MODEL = 'meshy-7.1';
const DEFAULT_MESHY_TASK_TIMEOUT_MS = 600_000;
const MESHY_REQUEST_TIMEOUT_MS = 30_000;
/** Meshy rejects rigging inputs above 380,000 triangles; keep generated meshes well below it. */
const MESHY_MAX_TARGET_POLYCOUNT = 300_000;

/** Operations the Meshy provider runs itself: generation, then Meshy rigging and animation tasks. */
export const MESHY_MODEL_OPERATIONS = ['text_to_model', 'image_to_model', 'multiview_to_model', 'rig', 'retarget', 'rig_retarget'];
/** `native_rig_chain` tells selectCompatible3dModel that this model runs base -> rig -> animation itself, like Tripo. */
const MESHY_MODEL_CAPABILITIES = { glb: true, glb_rig: true, native_rig_chain: true };

export const meshyModels: Cloud3dModelEntry[] = [
  {
    modelId: 'meshy-7.1',
    operations: MESHY_MODEL_OPERATIONS,
    capabilities: MESHY_MODEL_CAPABILITIES,
    label: 'Meshy 7.1 (GLB + PBR + optional rig/animation)',
    tier: 'flagship',
    bestFor: ['3d-mesh', 'text-to-3d', 'image-to-3d', 'multiview-to-3d', 'humanoid-rig'],
    description: 'Generate PBR textured .glb meshes from text, 1 reference image or 2–4 multi-angle images, with optional Meshy auto-rigging and animation library clips.',
  },
  {
    modelId: 'meshy-6',
    operations: MESHY_MODEL_OPERATIONS,
    capabilities: MESHY_MODEL_CAPABILITIES,
    label: 'Meshy 6',
    tier: 'balanced',
    bestFor: ['3d-mesh', 'text-to-3d', 'image-to-3d', 'multiview-to-3d'],
    description: 'Previous-generation Meshy model for textured .glb meshes.',
  },
  {
    modelId: 'meshy-6-lite',
    operations: MESHY_MODEL_OPERATIONS,
    capabilities: MESHY_MODEL_CAPABILITIES,
    label: 'Meshy 6 Lite',
    tier: 'fast',
    bestFor: ['3d-mesh', 'text-to-3d', 'image-to-3d', 'multiview-to-3d', 'low-poly-prop'],
    description: 'Fast, low-cost Meshy model for props and drafts.',
  },
];

export type MeshyEnvConfig = { baseUrl: string; apiKey: string; taskTimeoutMs: number };

/**
 * Read Meshy credentials from the environment. `MESHY_API_KEY` (or a file named by
 * `MESHY_API_KEY_FILE`) enables the provider; `OPENMOTION_MESHY_ENABLED=0` disables it;
 * `MESHY_BASE_URL` overrides the API origin and `MESHY_TASK_TIMEOUT_MS` the per-task deadline.
 */
export function readMeshyEnvConfig(env: NodeJS.ProcessEnv = process.env): MeshyEnvConfig | undefined {
  if (env.OPENMOTION_MESHY_ENABLED === '0' || env.OPENMOTION_MESHY_ENABLED === 'false') return undefined;
  let apiKey = env.MESHY_API_KEY?.trim();
  const keyFile = env.MESHY_API_KEY_FILE?.trim();
  if (!apiKey && keyFile && existsSync(keyFile)) {
    try {
      apiKey = readFileSync(keyFile, 'utf8').trim() || undefined;
    } catch {
      apiKey = undefined;
    }
  }
  if (!apiKey) return undefined;
  const baseUrl = (env.MESHY_BASE_URL?.trim() || MESHY_DEFAULT_BASE_URL).replace(/\/+$/, '');
  const rawTimeout = Number(env.MESHY_TASK_TIMEOUT_MS);
  const taskTimeoutMs = Number.isFinite(rawTimeout) && rawTimeout >= 30_000 ? rawTimeout : DEFAULT_MESHY_TASK_TIMEOUT_MS;
  return { baseUrl, apiKey, taskTimeoutMs };
}

export type MeshyClient = {
  fetcher: Fetcher;
  baseUrl: string;
  apiKey: string;
  taskTimeoutMs: number;
  pollMs: number;
  report?: (stage: CapabilityScriptStage, meta?: CapabilityScriptTelemetryMeta) => void;
};

export type MeshyTaskKind = 'text-to-3d' | 'image-to-3d' | 'multi-image-to-3d' | 'rigging' | 'animations';

const TASK_PATHS: Record<MeshyTaskKind, string> = {
  'text-to-3d': '/openapi/v2/text-to-3d',
  'image-to-3d': '/openapi/v2/image-to-3d',
  'multi-image-to-3d': '/openapi/v2/multi-image-to-3d',
  rigging: '/openapi/v2/rigging',
  animations: '/openapi/v2/animations',
};
/** API v2 reads every task kind on one route. */
const TASKS_PATH = '/openapi/v2/tasks';
const ANIMATION_LIBRARY_PATH = '/openapi/v2/animations/library';
/** Upper bound for a `Retry-After` wait between polls. */
const MESHY_MAX_RETRY_AFTER_MS = 30_000;

/** A Meshy API v2 task object. Results live in `output`, which is `null` until the task succeeds. */
export type MeshyTask = {
  id: string;
  status: string;
  progress?: number;
  output?: Record<string, unknown> | null;
  task_error?: { type?: string; message?: string; code?: string | null } | null;
  [key: string]: unknown;
};

/** `task_error.type` values that a new attempt can fix without changing the input. */
const TRANSIENT_TASK_ERROR_TYPES = new Set(['timeout', 'service_unavailable', 'server_error']);

/** What to tell the user for a rejected request, by HTTP status and Meshy API v2 error `code`. */
function meshyErrorHint(status: number, code: string, retryAfterMs?: number): string {
  if (status === 401) return 'check MESHY_API_KEY';
  if (status === 402) {
    if (code === 'insufficient_credits') return 'the Meshy account does not have enough credits';
    if (code === 'credit_limit_reached') return 'a Meshy member, workspace or API key credit limit was reached';
    if (code === 'plan_upgrade_required') return 'the Meshy plan does not allow this request';
    return 'not enough Meshy credits, a credit limit, or a plan without API access';
  }
  if (code.startsWith('moderation_blocked') && code !== 'moderation_blocked_ip_filtering') {
    return 'blocked by Meshy content moderation; change the prompt or images';
  }
  if (status === 403) {
    if (code === 'ip_not_authorized') return "the request came from outside the API key's IP allowlist";
    if (code === 'moderation_blocked_ip_filtering') return "the organization's IP filtering blocked the input";
    if (code === 'plan_upgrade_required') return 'the Meshy plan does not allow this request';
    return '';
  }
  if (status === 429) {
    if (code === 'pending_task_limit_reached') return 'too many Meshy tasks are queued or running; wait for one to finish, then retry';
    if (code === 'concurrent_task_limit_reached') return 'the limit for tasks running without credits was reached; wait for a task to finish or add credits';
    return retryAfterMs !== undefined
      ? `Meshy rate limit; wait ${Math.ceil(retryAfterMs / 1000)}s and retry`
      : 'Meshy rate limit; wait a moment and retry';
  }
  return '';
}

type MeshyResponse<T> = { data: T; retryAfterMs?: number };

async function meshyRequest<T = any>(client: MeshyClient, endpoint: string, init: RequestInit = {}): Promise<MeshyResponse<T>> {
  const res = await client.fetcher(`${client.baseUrl}${endpoint}`, {
    ...init,
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${client.apiKey}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(MESHY_REQUEST_TIMEOUT_MS),
  });
  const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'), MESHY_MAX_RETRY_AFTER_MS);
  const text = await res.text();
  let parsed: any;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = {};
  }
  if (!res.ok) {
    // API v2 error bodies are `{ type, code, message, doc_url }`; keep them short and never echo request input.
    const code = typeof parsed?.code === 'string' ? parsed.code : '';
    const detail = typeof parsed?.message === 'string' ? parsed.message.slice(0, 300) : `HTTP ${res.status}`;
    const hint = meshyErrorHint(res.status, code, retryAfterMs);
    throw new ProviderError(
      `Meshy HTTP ${res.status}${code ? ` ${code}` : ''} on ${endpoint}: ${detail}${hint ? ` (${hint})` : ''}`,
      res.status,
      code || undefined,
      'api',
      retryAfterMs,
    );
  }
  return { data: parsed as T, retryAfterMs };
}

async function meshyJson<T = any>(client: MeshyClient, endpoint: string, init: RequestInit = {}): Promise<T> {
  return (await meshyRequest<T>(client, endpoint, init)).data;
}

/** Only rate limits, server errors and network failures are worth another poll. */
function isRetryableMeshyError(error: unknown): boolean {
  const status = (error as { status?: number })?.status;
  if (status === undefined) return isTransientNetworkError(error);
  return status === 429 || (status >= 500 && status <= 599);
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Submit one Meshy task (unless `existingTaskId` resumes it) and read it on `GET /openapi/v2/tasks/{id}`
 * until it reaches a terminal state, waiting `Retry-After` when Meshy sends it. Meshy documents no
 * idempotency header, so callers persist the task id via `onSubmitted` before polling and resume with
 * `existingTaskId` instead of submitting again.
 */
export async function submitAndWaitMeshyTask(
  client: MeshyClient,
  kind: MeshyTaskKind,
  body: Record<string, unknown>,
  options: {
    existingTaskId?: string;
    onSubmitted?: (taskId: string) => Promise<void>;
    telemetry?: CapabilityScriptTelemetryMeta;
  } = {},
): Promise<MeshyTask> {
  const meta = options.telemetry ?? {};
  let taskId = options.existingTaskId;
  let waitMs = 0;
  if (!taskId) {
    client.report?.('submitting', meta);
    const submitted = await meshyRequest<any>(client, TASK_PATHS[kind], { method: 'POST', body: JSON.stringify(body) });
    // v2 creates return the task object; Text to 3D also repeats the id in `result`.
    const created = submitted.data;
    taskId = typeof created?.id === 'string' && created.id
      ? created.id
      : typeof created?.result === 'string' ? created.result : '';
    if (!taskId) {
      throw new Error(`Meshy ${kind} submit returned no task id`);
    }
    await options.onSubmitted?.(taskId);
    waitMs = submitted.retryAfterMs ?? client.pollMs;
  }

  client.report?.('polling', { ...meta, remoteId: taskId });
  const taskPath = `${TASKS_PATH}/${encodeURIComponent(taskId)}`;
  const deadline = Date.now() + client.taskTimeoutMs;
  let reconnecting = false;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(waitMs, remaining));
    let read: MeshyResponse<MeshyTask>;
    try {
      read = await meshyRequest<MeshyTask>(client, taskPath);
    } catch (error) {
      if (!isRetryableMeshyError(error)) {
        if (error instanceof Error) {
          error.message = `${error.message} (while reading Meshy ${kind} task ${taskId}; the task may still finish and use credits)`;
        }
        throw error;
      }
      if (!reconnecting) {
        reconnecting = true;
        client.report?.('reconnecting', { ...meta, remoteId: taskId });
      }
      waitMs = (error as { retryAfterMs?: number }).retryAfterMs ?? client.pollMs;
      continue;
    }
    if (reconnecting) {
      reconnecting = false;
      client.report?.('polling', { ...meta, remoteId: taskId });
    }
    const task = read.data;
    const status = String(task?.status ?? '').toUpperCase();
    if (status === 'SUCCEEDED') return { ...task, id: String(task.id ?? taskId), status };
    if (status === 'FAILED' || status === 'CANCELED') {
      const message = task?.task_error?.message || status.toLowerCase();
      const type = typeof task?.task_error?.type === 'string' ? task.task_error.type : undefined;
      const code = typeof task?.task_error?.code === 'string' ? task.task_error.code : undefined;
      const next = type && TRANSIENT_TASK_ERROR_TYPES.has(type)
        ? ' (a temporary failure on Meshy\'s side; run again with a new requestId)'
        : '';
      client.report?.('remote_failed', { ...meta, remoteId: taskId, remoteTerminal: true });
      throw withErrorMeta(
        new Error(`Meshy ${kind} task ${taskId} ${status.toLowerCase()}: ${String(message)}${next}`),
        { ...(code ?? type ? { upstreamCode: code ?? type } : {}), errorSource: 'api' },
      );
    }
    waitMs = read.retryAfterMs ?? client.pollMs;
  }
  throw new Error(`Meshy ${kind} task ${taskId} timed out after ${Math.round(client.taskTimeoutMs / 1000)}s; it may still finish and use credits, so retry the same requestId to resume it`);
}

/** Pick the downloadable GLB URL from a succeeded Meshy task of any kind (API v2 `output`). */
export function meshyGlbUrl(task: MeshyTask, kind: MeshyTaskKind): string {
  const output = (task.output && typeof task.output === 'object' ? task.output : {}) as Record<string, any>;
  const candidate: unknown = kind === 'rigging'
    ? output.rigged_character_glb_url
    : kind === 'animations'
      ? output.animation_glb_url
      : output.model_urls?.glb;
  if (typeof candidate !== 'string' || !candidate.trim()) {
    throw new Error(`Meshy ${kind} task ${task.id} succeeded without a GLB download URL`);
  }
  return candidate.trim();
}

/** Build the mesh parameters shared by Text to 3D, Image to 3D and Multi-Image to 3D. */
export function meshyMeshParameters(
  params: Record<string, unknown>,
  faceLimit: number,
): Record<string, unknown> {
  const rawPolycount = Number(params.target_polycount ?? faceLimit);
  const targetPolycount = Number.isFinite(rawPolycount)
    ? Math.max(100, Math.min(MESHY_MAX_TARGET_POLYCOUNT, Math.round(rawPolycount)))
    : faceLimit;
  const mesh: Record<string, unknown> = {
    should_remesh: params.should_remesh !== undefined ? Boolean(params.should_remesh) : true,
    // Quad topology is valid on Meshy, but the game runtime and rig limits are computed for triangles.
    topology: params.topology === 'quad' ? 'quad' : 'triangle',
    target_polycount: targetPolycount,
    target_formats: ['glb'],
  };
  for (const key of ['pose_mode', 'geometry_resolution', 'decimation_mode', 'moderation', 'auto_size', 'origin_at']) {
    if (params[key] !== undefined) mesh[key] = params[key];
  }
  return mesh;
}

/**
 * The texture model, which API v2 requires on every textured task: `parameters.texture_model` when
 * set, otherwise Meshy 7, which every geometry model accepts on all three endpoints at the same price.
 * Other values go to Meshy unchanged, so an unsupported pair fails with Meshy's own 400 before any
 * credits are spent.
 */
export function meshyTextureModel(params: Record<string, unknown>): string {
  const requested = typeof params.texture_model === 'string' ? params.texture_model.trim() : '';
  return requested || 'meshy-7';
}

/** Texture parameters shared by Text to 3D, Image to 3D and Multi-Image to 3D. */
export function meshyTextureParameters(params: Record<string, unknown>): Record<string, unknown> {
  const textureModel = meshyTextureModel(params);
  const texture: Record<string, unknown> = {
    texture_model: textureModel,
    // Meshy N1 paints base color only, so `enable_pbr: true` would be rejected with it.
    enable_pbr: textureModel === 'meshy-n1' ? false : params.pbr !== undefined ? Boolean(params.pbr) : true,
  };
  for (const key of ['texture_prompt', 'texture_image_url', 'texture_resolution', 'remove_lighting']) {
    if (params[key] !== undefined) texture[key] = params[key];
  }
  return texture;
}

/**
 * Verified Meshy animation library ids for the shared rig presets. Everything else is resolved
 * by name through the free `GET /openapi/v2/animations/library?search=` endpoint at run time.
 */
const MESHY_BIPED_ACTION_IDS: Record<string, number> = {
  idle: 0,
  walk: 30,
  run: 14,
  slash: 97,
  attack: 4,
};

function presetShortName(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const withoutPreset = lower.startsWith('preset:') ? lower.slice('preset:'.length) : lower;
  return withoutPreset.startsWith('mixamo-') ? withoutPreset.slice('mixamo-'.length) : withoutPreset;
}

/**
 * Resolve requested animations to Meshy action ids. Accepts numeric ids, shared presets
 * (`preset:idle`, `mixamo-run`, `walk`) and free-text library names (`Left_Slash`).
 */
export async function resolveMeshyActionIds(
  client: MeshyClient,
  requested: readonly (string | number)[],
  rigType: 'biped' | 'quadruped' = 'biped',
): Promise<{ actionIds: number[]; labels: string[] }> {
  const actionIds: number[] = [];
  const labels: string[] = [];
  for (const entry of requested) {
    if (typeof entry === 'number' || /^\d+$/.test(String(entry).trim())) {
      const id = Number(entry);
      if (!actionIds.includes(id)) { actionIds.push(id); labels.push(String(id)); }
      continue;
    }
    const name = presetShortName(String(entry));
    if (!name) continue;
    let id = rigType === 'biped' ? MESHY_BIPED_ACTION_IDS[name] : undefined;
    let label = name;
    if (id === undefined) {
      const library = await meshyJson<any>(client, `${ANIMATION_LIBRARY_PATH}?search=${encodeURIComponent(name)}`);
      const items: any[] = Array.isArray(library) ? library : Array.isArray(library?.result) ? library.result : Array.isArray(library?.items) ? library.items : [];
      const match = items.find(item => typeof item?.action_id === 'number' && (!item.rig_type || String(item.rig_type).toLowerCase() === rigType));
      if (!match) {
        throw new Error(`Meshy animation "${String(entry)}" was not found in the Meshy animation library for ${rigType} rigs; pass a numeric parameters.action_ids entry from https://docs.meshy.ai/api/animation-library`);
      }
      id = match.action_id as number;
      label = typeof match.name === 'string' ? match.name : name;
    }
    if (!actionIds.includes(id)) { actionIds.push(id); labels.push(label); }
  }
  if (actionIds.length > 10) {
    throw new Error(`Meshy animation requests accept at most 10 actions (got ${actionIds.length})`);
  }
  return { actionIds, labels };
}
