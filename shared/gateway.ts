import type { LibraryGeneration } from './asset-library.ts';
import type { ModelAudioKind } from './audio-kind.ts';
import type { GenerationOptions } from './generation-options.ts';
import { openDesignImageReferenceCap } from './opendesign-models.ts';
import type {
  MediaGenerationAccountPlan,
  MediaGenerationEntrySurface,
  MediaGenerationErrorCode,
  MediaGenerationFailurePhase,
} from '../tracking/tool-fields.ts';
/** Public contract shared by the model gateway, MCP and Studio. Never contains credentials. */
export const modalities = ['image', 'video', 'audio'] as const;
export type Modality = typeof modalities[number];
export { mediaProviders } from './provider-registry.ts';
/** Built-in media IDs and service-registered compatible connections share one route identity. */
export type ProviderId = string;
export type MediaModalityLimit = {
  max_file_bytes?: number;
  allowed_mime_types?: string[];
};
export type MediaModelLimits = {
  max_file_bytes?: number;
  allowed_mime_types?: string[];
  max_prompt_length?: number;
  motion_max_prompt_length?: number;
  by_modality?: Partial<Record<'image' | 'video' | 'audio', MediaModalityLimit>>;
};
export type MediaModelEndpoint = {
  method: 'GET' | 'POST';
  path: string;
};
export type Model = {
  id: string; provider: ProviderId; modelId: string; label: string; modality: Modality;
  source: 'builtin' | 'live' | 'custom'; mode: string;
  /** Provider-published audio domain (`speech` | `music` | `sfx`) when known from catalog metadata. */
  audioKind?: ModelAudioKind;
  defaults?: Record<string, unknown>; description?: string;
  /** Provider-published routing tags (e.g. `fast`, `budget`, `high_quality`, `multi_reference`, `1080p`, `long_duration`). */
  recommendedCapabilities?: string[];
  /** Cloud: true/false is explicit provider evidence; absent means editing capability is unknown. */
  supportsImageReference?: boolean;
  /** Most input images the provider accepts: edit references for images, a first frame for video. */
  maxInputImages?: number;
  /** Provider-published native options (durations, resolutions, ratios, quality, sizes) shown during discovery. */
  nativeOptions?: Record<string, unknown>;
  /** Server-published input limits from `expand=schema` (prompt length, upload byte cap, allowed MIME types). */
  limits?: MediaModelLimits;
  /** Compact server-published speech voice IDs extracted from `expand=schema` for newly onboarded speech models. */
  schemaVoices?: string[];
  /** Maintained, provider-native controls, shared by Studio and MCP discovery. */
  generationOptions?: GenerationOptions;
};
export type Agent = { id: string; label: string; installed: boolean; authenticated: boolean;
  imageGeneration: boolean; available: boolean; reason: string;
  /** True when local CLI status detection timed out under load instead of reporting a definitive unavailable state. */
  probeTimedOut?: boolean };
/** Advisory hints for signed-in accounts only; absent for signed-out or expired sessions. */
export type AccountMediaEntitlement = {
  mediaEntitlement: 'included' | 'not-included' | 'unknown';
  plan?: string;
  hasBalance?: boolean;
  /** Live account model IDs explicitly returned by the server's per-user catalog on a `not-included` plan (e.g. Go-entitled MAGI-2). */
  entitledModelIds?: string[];
};
export type ProviderState = { id: ProviderId; label: string; enabled: boolean; configured: boolean;
  available: boolean; credentialSource: 'stored' | 'environment' | 'local-agent' | 'account' | 'none';
  verification: 'unverified' | 'verified' | 'rejected'; reason: string; checkedAt?: number; baseUrl?: string } & Partial<AccountMediaEntitlement>;
export type GatewayStatus = { providers: ProviderState[]; agents: Agent[];
  routes: Partial<Record<Modality, string>>;
  capabilities: { modality: Modality; available: boolean; modelIds: string[]; selectedModelId?: string }[] };
export type GenerateInput = { modality: Modality; prompt: string; model?: string;
  mode?: string;
  projectId?: string; parameters?: Record<string, unknown>; idempotencyKey?: string;
  capabilityId?: string; capabilityOptions?: Record<string, unknown>;
  /** Workspace assets can be generated without creating or selecting a film project. */
  library?: LibraryGeneration;
  /** Project-relative input image. Supported only by explicitly capable adapters. */
  referenceAsset?: string;
  /** Reserved for editor consumers. Recorded only; does not silently edit a composition. */
  usage?: { compositionId?: string; elementId?: string; property?: string } };
export type GeneratedAsset = { path: string; mimeType: string; bytes: number; available?: boolean };
export type GenerationJob = { id: string; projectId?: string; library?: LibraryGeneration & { assetId: string; createNew?: boolean }; libraryAssets?: { assetId: string; versionId: string }[]; state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  /** New generation results also belong to the local workspace library. */
  saveToLibrary?: boolean;
  /** Durable local outputs remain; retry_save never invokes a model. */
  savePending?: boolean;
  providerOrigin?: string;
  providerRevision?: string;
  modality: Modality; prompt: string; model: Model; parameters: Record<string, unknown>;
  capabilityId?: string; capabilityOptions?: Record<string, unknown>;
  usage?: GenerateInput['usage']; idempotencyKey?: string; requestHash: string;
  reference?: { path: string; sha256: string; mimeType: string; bytes: number };
  /** Every snapshotted input image in submission order; `reference` remains the first one for older readers. */
  references?: { path: string; sha256: string; mimeType: string; bytes: number }[];
  /** Provider result metadata kept with the job, such as speech timestamps. */
  result?: Record<string, unknown>;
  /** Cloud confirmed failure/cancellation; polling cannot recover this task. */
  remoteTerminal?: boolean;
  /** Earliest timestamp (ms) when a cooled-down queued job may be claimed again. */
  nextAttemptAt?: number;
  /** Number of automatic bounded requeues after confirmed server-busy / rate-limit rejections. */
  busyRequeueCount?: number;
  /** Timestamp (ms) when the current bounded busy-requeue window started. */
  busyRequeueStartedAt?: number;
  /** Cumulative busy-attempt execution + backoff delay (ms) consumed by this job's own server-busy retries (excludes local queue wait behind other jobs). */
  busyRequeueBudgetMs?: number;
  /** Timestamp (ms) when the current queued interval started (for accurate multi-requeue queue_wait_ms telemetry). */
  queuedSinceAt?: number;
  /** Accumulated pure queued wait duration (ms) across claims in the current attempt. */
  queueWaitAccumMs?: number;
  /** Rotated submission idempotency key used after a confirmed retryable terminal remote task so AMR creates a fresh task while X-OpenMotion-Job-Id stays job.id. */
  submitIdempotencyKey?: string;
  /** Original account image transfer; signed URLs and credentials are never persisted. */
  download?: { assetId: string; receivedBytes: number; totalBytes: number };
  createdAt: number; updatedAt: number; startedAt?: number; workerPid?: number;
  phase: string; error?: string; errorCode?: string; retryable?: boolean; remoteId?: string; assets: GeneratedAsset[];
  /** Internal telemetry metadata; never contains credentials, prompts or user content. */
  attemptKind?: 'initial' | 'resume' | 'retry_save';
  telemetryRequestId?: string;
  attemptId?: string;
  attemptCount?: number;
  attemptCreatedAt?: number;
  entrySurface?: MediaGenerationEntrySurface;
  accountPlan?: MediaGenerationAccountPlan;
  lastErrorCode?: MediaGenerationErrorCode;
  lastFailurePhase?: MediaGenerationFailurePhase;
  trackingHost?: { host_agent: string; host_agent_source: string; mcp_client_name?: string; mcp_client_version?: string } };

/**
 * True when a model is runnable on its provider's live status.
 * Signed-in Free/Go accounts (`mediaEntitlement === 'not-included'`) still run specific
 * live models explicitly listed in `provider.entitledModelIds` by the server catalog
 * (e.g. Go-entitled MAGI-2), while keeping all other account models and placeholders locked.
 */
export function isModelRunnableOnProvider(
  model: Pick<Model, 'id' | 'provider'>,
  providers: readonly Pick<ProviderState, 'id' | 'available' | 'mediaEntitlement' | 'entitledModelIds'>[],
): boolean {
  const provider = providers.find(item => item.id === model.provider);
  if (!provider?.available) return false;
  if (model.provider !== 'account' || provider.mediaEntitlement !== 'not-included') return true;
  return Boolean(provider.entitledModelIds?.includes(model.id));
}
/** Effective adapter input contract, shared by service validation and existing Studio controls. */
export function modelReferenceLimit(model: Model): number {
  if (model.modality === 'image' && model.supportsImageReference) {
    if (model.provider === 'codex') return 1;
    const cap = ['opendesign', 'account'].includes(model.provider) ? openDesignImageReferenceCap(model.modelId) : undefined;
    // Earlier Cloud syncs persisted a synthetic maxInputImages: 1 when nativeOptions omitted max_input_images.
    const syntheticCloudFallback = model.provider === 'opendesign' && model.maxInputImages === 1
      && Boolean(model.nativeOptions) && !(Number.isInteger(model.nativeOptions?.max_input_images) && (model.nativeOptions!.max_input_images as number) > 0);
    const declared = syntheticCloudFallback ? undefined : model.maxInputImages;
    // OpenDesign catalogues without an explicit max_input_images fall back to the measured limit (unknown models stay at 1).
    return Math.min(declared ?? cap ?? 1, cap ?? Infinity);
  }
  return model.modality === 'video' ? Math.min(model.maxInputImages ?? 0, 1) : 0;
}
/** True when an account media job supports resuming an existing remote task. */
export function accountResumableMedia(job: GenerationJob): boolean {
  return job.model.provider === 'account' && ['image', 'video', 'audio'].includes(job.modality);
}
/** Local eligibility; the service additionally rechecks project, origin and credentials. */
export function resumableJob(job: GenerationJob): boolean {
  return (job.model.provider === 'opendesign' || accountResumableMedia(job))
    && typeof job.remoteId === 'string' && /^[a-zA-Z0-9_-]{1,180}$/.test(job.remoteId)
    && job.state === 'failed' && !job.savePending && !job.remoteTerminal
    && job.retryable !== false
    && !legacyRemoteTerminal(job);
}
/** Earlier adapters recorded a Cloud-confirmed failure/cancellation only in the error message. */
export function legacyRemoteTerminal(job: GenerationJob): boolean {
  return /^OpenDesign Cloud task (failed|cancelled)\b|^Account media task failed[.:]/.test(job.error ?? '');
}
