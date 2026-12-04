import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { GenerationJob, MediaModalityLimit, MediaModelEndpoint, MediaModelLimits, Model } from '../shared/gateway.ts';
import { isSfxModel, isSpeechModel } from '../shared/audio-kind.ts';
import { openDesignImageReferenceCap } from '../shared/opendesign-models.ts';
import { assertOpenDesignMediaRequestParameters, resolveGenerationParameters } from '../shared/generation-options.ts';
import { apiJson, publicProviderFetch, ProviderError, readUpstreamErrorCode, retryIdempotentSubmit, retryRead, withErrorMeta, type Fetcher } from './network.ts';
import { resolveRemoteTaskUpstreamCode } from '../tracking/tool-fields.ts';
import type { ProviderAdapter, ProviderContext } from './providers.ts';
import {
  computeOpenDesignPerImageBudget,
  normalizeUploadLimitOrigin,
  resolveOpenDesignUploadConstraints,
  uploadOpenDesignReference,
  type OpenDesignUploadConstraints,
} from './reference-upload.ts';

export const productionApi = 'https://amr-api.open-design.ai';
// Phase 1 OPEND-5839 migration: request strictly additive `expand=schema` metadata alongside
// legacy `capabilities`, with automatic fallback to `OPEN_DESIGN_MEDIA_MODELS_LEGACY_PATH` on HTTP 400/422
// for older or strict custom gateways. Existing `TODO(OPEND-5839)` fallbacks remain active for known
// models until OPEND-5552 + OPEND-6182 land in production.
export const OPEN_DESIGN_MEDIA_MODELS_LEGACY_PATH = '/api/v1/media/models?include_audio=true';
export const OPEN_DESIGN_MEDIA_MODELS_PATH = '/api/v1/media/models?include_audio=true&expand=schema';
const CLOUD_MODEL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,179}$/;
const ACCOUNT_MODEL_ID_PATTERN = /^[\w./:-]{1,180}$/;

/** Fetch `/api/v1/media/models` with `expand=schema`, falling back once to the legacy query on HTTP 400/422. */
export async function fetchOpenDesignMediaModels(
  baseUrl: string,
  bearer: string,
  fetcher: Fetcher = publicProviderFetch,
  options: { signal?: AbortSignal; timeoutMs?: number; maxBytes?: number } = {},
): Promise<{ models: unknown[] }> {
  const init: RequestInit = {
    headers: { Authorization: `Bearer ${bearer}` },
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const limits = {
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
  };
  try {
    return await apiJson(fetcher, baseUrl + OPEN_DESIGN_MEDIA_MODELS_PATH, init, limits);
  } catch (error) {
    if (error instanceof ProviderError && (error.status === 400 || error.status === 422)) {
      return apiJson(fetcher, baseUrl + OPEN_DESIGN_MEDIA_MODELS_LEGACY_PATH, init, limits);
    }
    throw error;
  }
}

/** Custom Cloud gateways keep their existing idempotency protocol. */
export function mediaSubmitHeaders(baseUrl: string, jobId: string, idempotencyKey = jobId): Record<string, string> {
  return {
    'Idempotency-Key': idempotencyKey,
    ...(baseUrl === productionApi ? { 'X-Source-Product': 'openmotion', 'X-OpenMotion-Job-Id': jobId } : {}),
  };
}

export type ParsedOpenDesignMediaModel = Model & { enabled: boolean };

const MAX_MODEL_DESCRIPTION_CHARS = 1500;
const MAX_MODEL_LABEL_CHARS = 120;
const MAX_RECOMMENDED_CAPABILITIES = 16;
const MAX_CAPABILITY_TAG_CHARS = 64;
const MAX_SCHEMA_DEPTH = 12;
const MAX_SCHEMA_KEYS = 128;
const MAX_SCHEMA_ARRAY_ITEMS = 256;
const MAX_SCHEMA_JSON_BYTES = 65_536;
const SAFE_OPERATION_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/i;
const MIME_TYPE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parsePositiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function parseMimeTypes(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = [...new Set(
    raw
      .filter((entry): entry is string => typeof entry === 'string')
      .map(entry => entry.trim().toLowerCase())
      .filter(entry => MIME_TYPE_PATTERN.test(entry)),
  )].slice(0, 32);
  return cleaned.length > 0 ? cleaned : undefined;
}

function parseModalityLimit(raw: unknown): MediaModalityLimit | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const maxFileBytes = parsePositiveInt(raw.max_file_bytes);
  const allowedMimeTypes = parseMimeTypes(raw.allowed_mime_types);
  if (maxFileBytes === undefined && !allowedMimeTypes) return undefined;
  return {
    ...(maxFileBytes !== undefined ? { max_file_bytes: maxFileBytes } : {}),
    ...(allowedMimeTypes ? { allowed_mime_types: allowedMimeTypes } : {}),
  };
}

export function parseMediaModelLimits(raw: unknown): MediaModelLimits | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const maxFileBytes = parsePositiveInt(raw.max_file_bytes);
  const maxPromptLength = parsePositiveInt(raw.max_prompt_length);
  const motionMaxPromptLength = parsePositiveInt(raw.motion_max_prompt_length);
  const allowedMimeTypes = parseMimeTypes(raw.allowed_mime_types);
  let byModality: Partial<Record<'image' | 'video' | 'audio', MediaModalityLimit>> | undefined;
  if (isPlainRecord(raw.by_modality)) {
    const collected: Partial<Record<'image' | 'video' | 'audio', MediaModalityLimit>> = {};
    for (const key of ['image', 'video', 'audio'] as const) {
      const parsed = parseModalityLimit(raw.by_modality[key]);
      if (parsed) collected[key] = parsed;
    }
    if (Object.keys(collected).length > 0) byModality = collected;
  }
  if (
    maxFileBytes === undefined
    && maxPromptLength === undefined
    && motionMaxPromptLength === undefined
    && !allowedMimeTypes
    && !byModality
  ) {
    return undefined;
  }
  return {
    ...(maxFileBytes !== undefined ? { max_file_bytes: maxFileBytes } : {}),
    ...(allowedMimeTypes ? { allowed_mime_types: allowedMimeTypes } : {}),
    ...(maxPromptLength !== undefined ? { max_prompt_length: maxPromptLength } : {}),
    ...(motionMaxPromptLength !== undefined ? { motion_max_prompt_length: motionMaxPromptLength } : {}),
    ...(byModality ? { by_modality: byModality } : {}),
  };
}

export function parseMediaModelEndpoints(raw: unknown): MediaModelEndpoint[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const endpoints: MediaModelEndpoint[] = [];
  for (const item of raw) {
    if (endpoints.length >= 16) break;
    if (!isPlainRecord(item)) continue;
    const method = item.method === 'GET' || item.method === 'POST' ? item.method : undefined;
    const rawPath = typeof item.path === 'string' ? item.path.trim() : '';
    if (!method || !rawPath || !rawPath.startsWith('/') || rawPath.startsWith('//') || rawPath.length > 256) continue;
    endpoints.push({ method, path: rawPath });
  }
  return endpoints.length > 0 ? endpoints : undefined;
}

function cloneBoundedJson(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (depth >= MAX_SCHEMA_DEPTH) return undefined;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let i = 0; i < Math.min(value.length, MAX_SCHEMA_ARRAY_ITEMS); i++) {
      const cloned = cloneBoundedJson(value[i], depth + 1);
      if (cloned !== undefined) out.push(cloned);
    }
    return out;
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(value)) {
      if (count >= MAX_SCHEMA_KEYS) break;
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const cloned = cloneBoundedJson(v, depth + 1);
      if (cloned !== undefined) {
        out[k] = cloned;
        count++;
      }
    }
    return out;
  }
  return undefined;
}

export function sanitizeInputSchema(raw: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(raw)) return undefined;
  if (raw.type !== 'object' && !isPlainRecord(raw.properties)) return undefined;
  const cloned = cloneBoundedJson(raw, 0);
  if (!isPlainRecord(cloned)) return undefined;
  try {
    if (Buffer.byteLength(JSON.stringify(cloned), 'utf8') > MAX_SCHEMA_JSON_BYTES) return undefined;
  } catch {
    return undefined;
  }
  return cloned;
}

export function extractSchemaOperations(row: any, inputSchema?: Record<string, unknown>): string[] | undefined {
  const ops = new Set<string>();
  const addList = (raw: unknown) => {
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (SAFE_OPERATION_NAME_PATTERN.test(trimmed)) ops.add(trimmed);
    }
  };
  addList(row?.capabilities?.operations);
  addList(row?.operations);
  const schemaProps = isPlainRecord(inputSchema?.properties) ? inputSchema!.properties : undefined;
  const opField = isPlainRecord(schemaProps?.operation) ? schemaProps!.operation : undefined;
  addList(opField?.enum);
  return ops.size > 0 ? [...ops] : undefined;
}

export type CompactSchemaParameter = {
  key: string;
  type?: string;
  enum?: (string | number | boolean)[];
  default?: string | number | boolean;
  min?: number;
  max?: number;
  required?: boolean;
  description?: string;
};

export function extractSchemaParameterSummary(
  inputSchema?: Record<string, unknown>,
  maxParams = 28,
): CompactSchemaParameter[] | undefined {
  const rootProps = isPlainRecord(inputSchema?.properties) ? inputSchema!.properties : undefined;
  const paramsNode = isPlainRecord(rootProps?.parameters) ? rootProps!.parameters : undefined;
  const paramProps = isPlainRecord(paramsNode?.properties) ? paramsNode!.properties : undefined;
  if (!paramProps) return undefined;
  const requiredSet = new Set(
    Array.isArray(paramsNode?.required)
      ? paramsNode!.required.filter((entry): entry is string => typeof entry === 'string')
      : [],
  );
  const summary: CompactSchemaParameter[] = [];
  for (const [key, rawDef] of Object.entries(paramProps)) {
    if (summary.length >= maxParams) break;
    if (!isPlainRecord(rawDef)) continue;
    const item: CompactSchemaParameter = { key };
    if (typeof rawDef.type === 'string' && rawDef.type.trim()) item.type = rawDef.type.trim();
    if (Array.isArray(rawDef.enum)) {
      const values = rawDef.enum
        .filter((v): v is string | number | boolean => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
        .slice(0, 16);
      if (values.length > 0) item.enum = values;
    }
    if (typeof rawDef.default === 'string' || typeof rawDef.default === 'number' || typeof rawDef.default === 'boolean') {
      item.default = rawDef.default;
    }
    if (typeof rawDef.minimum === 'number' && Number.isFinite(rawDef.minimum)) item.min = rawDef.minimum;
    if (typeof rawDef.maximum === 'number' && Number.isFinite(rawDef.maximum)) item.max = rawDef.maximum;
    if (requiredSet.has(key)) item.required = true;
    if (typeof rawDef.description === 'string') {
      const clean = rawDef.description.replace(/\s+/g, ' ').trim();
      if (clean) item.description = clean.length > 140 ? `${clean.slice(0, 139)}…` : clean;
    }
    summary.push(item);
  }
  return summary.length > 0 ? summary : undefined;
}

function publishedDisplayName(row: any): string | undefined {
  if (typeof row?.display_name === 'string' && row.display_name.trim()) {
    return row.display_name.trim().slice(0, MAX_MODEL_LABEL_CHARS);
  }
  return undefined;
}

/** Parse server-published `llm_description` / `description` and `recommended_capabilities` tags from `/api/v1/media/models`. */
function routingMetadata(row: any): { description?: string; recommendedCapabilities?: string[] } {
  const rawDescription: string | undefined = typeof row?.llm_description === 'string' && row.llm_description.trim()
    ? row.llm_description.trim()
    : typeof row?.description === 'string' && row.description.trim()
      ? row.description.trim()
      : undefined;
  const description = rawDescription ? rawDescription.slice(0, MAX_MODEL_DESCRIPTION_CHARS) : undefined;
  const rawTags: unknown[] | undefined = Array.isArray(row?.recommended_capabilities) ? row.recommended_capabilities : undefined;
  const recommendedCapabilities: string[] | undefined = rawTags
    ? [...new Set<string>(
        rawTags
          .filter((tag: unknown): tag is string => typeof tag === 'string')
          .map(tag => tag.trim().slice(0, MAX_CAPABILITY_TAG_CHARS))
          .filter(Boolean),
      )].slice(0, MAX_RECOMMENDED_CAPABILITIES)
    : undefined;
  return {
    ...(description ? { description } : {}),
    ...(recommendedCapabilities?.length ? { recommendedCapabilities } : {}),
  };
}

/** Shared parser for `/api/v1/media/models` rows across OpenDesign Cloud (API key) and signed-in Account. */
function openDesignAudioKind(kind: unknown): 'speech' | 'music' | 'sfx' | undefined {
  if (kind === 'audio_sound_effects') return 'sfx';
  if (kind === 'audio_music') return 'music';
  if (kind === 'audio_speech' || kind === 'audio') return 'speech';
  return undefined;
}

// TODO(OPEND-5839): remove once OPEND-6182 fixes byteplus-tts-2 TTS 1.0 voice enums in production Admin.
const INTERIM_SHIELDED_SPEECH_MODELS = new Set(['byteplus-tts-2', 'elevenlabs-v3']);

function extractSchemaSpeechVoices(modelId: string, audioKind: 'speech' | 'music' | 'sfx' | undefined, rawSchema: unknown): string[] | undefined {
  if (audioKind !== 'speech' || INTERIM_SHIELDED_SPEECH_MODELS.has(modelId)) return undefined;
  if (!isPlainRecord(rawSchema) || !isPlainRecord(rawSchema.properties)) return undefined;
  const voiceField = rawSchema.properties.voice;
  if (!isPlainRecord(voiceField) || !Array.isArray(voiceField.enum)) return undefined;
  const voices = [...new Set(
    voiceField.enum
      .filter((entry): entry is string => typeof entry === 'string')
      .map(entry => entry.trim())
      .filter(entry => entry.length > 0 && entry.length <= 120),
  )].slice(0, MAX_SCHEMA_ARRAY_ITEMS);
  return voices.length > 0 ? voices : undefined;
}

export function parseOpenDesignMediaCatalog(rows: unknown[], provider: 'opendesign' | 'account'): ParsedOpenDesignMediaModel[] {
  const idPattern = provider === 'account' ? ACCOUNT_MODEL_ID_PATTERN : CLOUD_MODEL_ID_PATTERN;
  return rows
    .filter((row: any) => typeof row?.model === 'string' && idPattern.test(row.model)
      && ['image', 'video', 'audio', 'audio_speech', 'audio_music', 'audio_sound_effects'].includes(row.kind))
    .map((row: any) => {
      const audioKind = openDesignAudioKind(row.kind);
      const limits = parseMediaModelLimits(row.limits);
      const schemaVoices = extractSchemaSpeechVoices(row.model, audioKind, row.input_schema);
      return {
        id: `${provider}:${row.model}`,
        provider,
        modelId: row.model,
        label: publishedDisplayName(row) ?? row.model,
        modality: row.kind.startsWith('audio') ? 'audio' : row.kind,
        mode: row.kind === 'audio_music' || row.kind === 'audio_sound_effects' ? 'text-to-audio' : row.kind.startsWith('audio') ? 'text-to-speech' : 'text-to-' + row.kind,
        ...(audioKind ? { audioKind } : {}),
        enabled: row.enabled !== false,
        source: 'live' as const,
        ...routingMetadata(row),
        ...inputImages(row, provider),
        ...(limits ? { limits } : {}),
        ...(schemaVoices ? { schemaVoices } : {}),
      };
    });
}

export async function cloudModels(baseUrl: string, key: string, fetcher: Fetcher = publicProviderFetch, signal?: AbortSignal): Promise<Model[]> {
  const body = await fetchOpenDesignMediaModels(baseUrl, key, fetcher, { signal, timeoutMs: 15_000 });
  if (!Array.isArray(body.models)) throw new Error('OpenDesign Cloud catalogue format changed');
  return parseOpenDesignMediaCatalog(body.models, 'opendesign')
    .filter(model => model.enabled)
    .map(({ enabled: _enabled, ...model }) => model);
}

export type Cloud3dModelEntry = {
  modelId: string;
  label: string;
  capabilities?: Record<string, unknown>;
  operations?: string[];
  limits?: MediaModelLimits;
  endpoints?: MediaModelEndpoint[];
  inputSchema?: Record<string, unknown>;
  description?: string;
  recommendedCapabilities?: string[];
  tier?: 'flagship' | 'balanced' | 'fast';
  bestFor?: string[];
};

const SPATIAL_3D_LABELS: Record<string, string> = {
  'tripo-3.0': 'Tripo 3D v3 (GLB + PBR + optional rig/retarget)',
};
const SPATIAL_WORLD_LABELS: Record<string, string> = {
  'worldlabs-atlas': 'World Labs Atlas v2 (Scene frames, RGB-D, Splats & Mesh)',
};

function filterSpatialEntries(
  models: unknown[],
  kind: '3d_generations' | 'world_generations',
  labels: Record<string, string>,
): Cloud3dModelEntry[] {
  return models
    .filter((row: any) => row?.enabled !== false && typeof row?.model === 'string' && CLOUD_MODEL_ID_PATTERN.test(row.model) && row.kind === kind)
    .map((row: any) => {
      const limits = parseMediaModelLimits(row.limits);
      const endpoints = parseMediaModelEndpoints(row.endpoints);
      const inputSchema = sanitizeInputSchema(row.input_schema);
      const operations = extractSchemaOperations(row, inputSchema);
      return {
        modelId: row.model,
        label: publishedDisplayName(row) ?? labels[row.model] ?? row.model,
        ...routingMetadata(row),
        ...(row.capabilities && typeof row.capabilities === 'object' && !Array.isArray(row.capabilities) ? { capabilities: row.capabilities } : {}),
        ...(operations ? { operations } : {}),
        ...(limits ? { limits } : {}),
        ...(endpoints ? { endpoints } : {}),
        ...(inputSchema ? { inputSchema } : {}),
      };
    });
}

export async function cloudSpatialCatalog(
  baseUrl: string,
  bearer: string,
  fetcher: Fetcher = publicProviderFetch,
): Promise<{ models3d: Cloud3dModelEntry[]; modelsWorld: Cloud3dModelEntry[] }> {
  // AMR returns only image/video unless include_audio=true is passed; falls back to legacy query on 400/422.
  const body = await fetchOpenDesignMediaModels(baseUrl, bearer, fetcher);
  if (!Array.isArray(body.models)) return { models3d: [], modelsWorld: [] };
  return {
    models3d: filterSpatialEntries(body.models, '3d_generations', SPATIAL_3D_LABELS),
    modelsWorld: filterSpatialEntries(body.models, 'world_generations', SPATIAL_WORLD_LABELS),
  };
}

export async function cloud3dModels(baseUrl: string, bearer: string, fetcher: Fetcher = publicProviderFetch): Promise<Cloud3dModelEntry[]> {
  return (await cloudSpatialCatalog(baseUrl, bearer, fetcher)).models3d;
}

export async function cloudWorldModels(baseUrl: string, bearer: string, fetcher: Fetcher = publicProviderFetch): Promise<Cloud3dModelEntry[]> {
  return (await cloudSpatialCatalog(baseUrl, bearer, fetcher)).modelsWorld;
}

/** Edit-capable image models accept references; video models with input images accept a first frame. */
function inputImages(row: any, provider: 'opendesign' | 'account' = 'opendesign'): Partial<Model> {
  const capabilities = row.capabilities && typeof row.capabilities === 'object' && !Array.isArray(row.capabilities) ? row.capabilities as Record<string, unknown> : undefined;
  if (!capabilities) return {};
  const max = Number.isInteger(capabilities.max_input_images) && (capabilities.max_input_images as number) > 0 ? capabilities.max_input_images as number : undefined;
  // TODO(OPEND-5839): remove openDesignImageReferenceCap fallback once expand=schema guarantees max_input_images on all edit-capable image models.
  if (row.kind === 'image' && capabilities.edits === true) {
    const cap = max ?? (provider === 'opendesign' ? openDesignImageReferenceCap(row.model) ?? 1 : undefined);
    return { nativeOptions: capabilities, supportsImageReference: true, ...(cap !== undefined ? { maxInputImages: cap } : {}) };
  }
  // Only the first-frame role is implemented; the provider maximum stays visible in nativeOptions.
  if (row.kind === 'video' && max) return { nativeOptions: capabilities, maxInputImages: 1 };
  return { nativeOptions: capabilities, ...(provider === 'opendesign' && row.kind === 'image' && capabilities.edits === false ? { supportsImageReference: false } : {}) };
}

/** Shared OpenDesign `/api/v1/media/*` endpoint and request payload builder for Cloud API key and signed-in Account. */
export function buildOpenDesignMediaRequest(
  job: Pick<GenerationJob, 'modality' | 'model' | 'prompt'>,
  parameters: Record<string, unknown>,
  uploadedIds: string[],
): { endpoint: string; payload: Record<string, unknown> } {
  const audio = job.modality === 'audio';
  const speech = audio && isSpeechModel(job.model);
  const soundEffects = audio && !speech && isSfxModel(job.model);
  if (audio) {
    const { voice, ...audioOptions } = parameters;
    if (speech) {
      return {
        endpoint: '/audio/speech',
        payload: { model: job.model.modelId, voice: typeof voice === 'string' ? voice.trim() : voice, parameters: { ...audioOptions, text: job.prompt } },
      };
    }
    if (soundEffects) {
      return {
        endpoint: '/audio/sound-effects',
        payload: { model: job.model.modelId, parameters: { ...audioOptions, text: job.prompt } },
      };
    }
    const { duration, ...rest } = parameters;
    const musicParameters = typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && rest.music_length_ms === undefined
      ? { ...rest, music_length_ms: Math.round(duration * 1000) }
      : parameters;
    return {
      endpoint: '/audio/music',
      payload: { model: job.model.modelId, parameters: { ...musicParameters, prompt: job.prompt } },
    };
  }
  if (job.modality === 'image') {
    const wireParameters = cloudImageParameters(parameters);
    const hasImages = uploadedIds.length > 0 || (Array.isArray(parameters.images) && parameters.images.length > 0);
    return {
      endpoint: hasImages ? '/images/edits' : '/images/generations',
      payload: { ...wireParameters, model: job.model.modelId, prompt: job.prompt, ...(uploadedIds.length ? { images: uploadedIds } : {}) },
    };
  }
  const images = uploadedIds.length ? { images: [{ asset_id: uploadedIds[0], role: 'first_frame' }] } : {};
  return {
    endpoint: '/videos/tasks',
    payload: { ...parameters, model: job.model.modelId, prompt: job.prompt, ...images },
  };
}

/** Cloud image requests carry ratio and resolution together as one `output` object. */
export function cloudImageParameters(parameters: Record<string, unknown>): Record<string, unknown> {
  const hasRatio = parameters.aspect_ratio !== undefined, hasResolution = parameters.resolution !== undefined;
  if (!hasRatio && !hasResolution) return parameters;
  if (parameters.size !== undefined) throw new Error('Cannot combine size with aspect_ratio or resolution.');
  if (parameters.output !== undefined) throw new Error('Cannot combine output with aspect_ratio or resolution.');
  if (typeof parameters.aspect_ratio !== 'string' || !parameters.aspect_ratio.trim() || typeof parameters.resolution !== 'string' || !parameters.resolution.trim()) {
    throw new Error('OpenDesign Cloud image requests require both aspect_ratio and resolution together, or an explicit output object.');
  }
  const { aspect_ratio, resolution, ...rest } = parameters;
  return { ...rest, output: { aspect_ratio: aspect_ratio.trim(), resolution: resolution.trim() } };
}

/** Three-step Cloud upload: create, PUT the bytes without credentials, then commit.
 * Automatically adapts oversized references to fit the rollout soft budget (8 MiB/image, 32 MiB/job)
 * and recovers once from a legacy pre-OPEND-5519 AMR HTTP 413 (`asset_too_large`) at `/uploads` or `/commit`.
 */
export async function uploadInputs(
  fetcher: Fetcher,
  api: string,
  headers: Record<string, string>,
  jobId: string,
  ctx: Pick<ProviderContext, 'references' | 'progress' | 'signal'>,
  constraints: Partial<OpenDesignUploadConstraints> = {},
  retryOptions?: { baseDelayMs?: number; verifyBeforeRetry?: () => Promise<void> },
): Promise<string[]> {
  const references = ctx.references ?? [];
  if (!references.length) return [];
  const origin = normalizeUploadLimitOrigin(api);
  const isOfficialOrigin = origin === productionApi;
  // Pre-verify snapshot sizes via stat() before uploading without retaining every Buffer in memory at once.
  for (const input of references) {
    const info = await stat(input.file);
    if (info.size !== input.bytes) throw new Error('Reference image changed after it was queued');
  }
  const budgetBytes = computeOpenDesignPerImageBudget(
    references.map(item => item.bytes),
    { origin, knownMaxBytes: constraints.maxInputImageBytes },
  );
  const ids: string[] = [];
  for (const [index, input] of references.entries()) {
    const bytes = await readFile(input.file);
    // Re-check exact byte length right after reading before any upload adaptation.
    if (bytes.length !== input.bytes) throw new Error('Reference image changed after it was queued');
    const { assetId } = await uploadOpenDesignReference({
      origin,
      bytes,
      filename: path.basename(input.file),
      budgetBytes,
      knownMaxBytes: constraints.maxInputImageBytes,
      preserveAlpha: constraints.preserveAlpha,
      transport: {
        uploadAttempt: async (prepared, keySuffix) => {
          await ctx.progress('uploading');
          // Do not auto-retry POST /uploads: AMR allocates a fresh asset_id on every call rather than replaying Idempotency-Key.
          const created = await apiJson(fetcher, api + '/uploads', {
            method: 'POST',
            headers: { ...headers, 'Idempotency-Key': `${jobId}-upload-${index}${keySuffix}` },
            body: JSON.stringify({ size_bytes: prepared.bytes.length, mime_type: prepared.mimeType }),
            signal: ctx.signal,
          });
          if (typeof created.asset_id !== 'string' || !/^[a-zA-Z0-9_-]{1,180}$/.test(created.asset_id) || typeof created.upload_url !== 'string' || !created.upload_url.startsWith('https://')) {
            throw new Error('OpenDesign Cloud did not return an upload target');
          }
          // Presigned storage PUT is idempotent: retry transient network drops and 5xx/429, never 4xx (e.g. 413/403).
          let putAttempt = 0;
          await retryRead(
            async () => {
              if (++putAttempt > 1) {
                // Re-verify bound credentials and provider availability before retransmitting after backoff.
                await ctx.progress('uploading');
                await retryOptions?.verifyBeforeRetry?.();
              }
              const put = await fetcher(created.upload_url, {
                method: 'PUT',
                headers: { 'Content-Type': prepared.mimeType, 'Content-Length': String(prepared.bytes.length) },
                body: prepared.bytes as unknown as BodyInit,
                redirect: 'error',
                signal: ctx.signal,
              });
              // Storage, not the API key, rejected this presigned PUT; do not report it as a credential failure.
              if (!put.ok) {
                throw withErrorMeta(
                  new Error(`OpenDesign Cloud reference upload storage HTTP ${put.status}; the job was not submitted`),
                  { status: put.status, errorSource: 'storage' },
                );
              }
            },
            ctx.signal,
            3,
            () => ctx.progress('reconnecting'),
            undefined,
            retryOptions?.baseDelayMs !== undefined ? { baseDelayMs: retryOptions.baseDelayMs } : undefined,
          );
          const committed = await retryIdempotentSubmit(
            async attempt => {
              if (attempt > 1) {
                // Re-verify bound credentials and provider availability immediately after backoff before sending the retry.
                await ctx.progress('uploading');
                await retryOptions?.verifyBeforeRetry?.();
              }
              return apiJson(fetcher, api + `/uploads/${created.asset_id}/commit`, {
                method: 'POST',
                headers: { ...headers, 'Idempotency-Key': `${jobId}-commit-${index}${keySuffix}` },
                body: '{}',
                signal: ctx.signal,
              });
            },
            ctx.signal,
            {
              enabled: isOfficialOrigin,
              ...(retryOptions?.baseDelayMs !== undefined ? { baseDelayMs: retryOptions.baseDelayMs } : {}),
              onRetry: () => ctx.progress('reconnecting'),
            },
          );
          if (committed.status !== 'ready') throw new Error('OpenDesign Cloud did not accept the reference image');
          return created.asset_id;
        },
      },
    });
    ids.push(assetId);
  }
  return ids;
}

export const opendesign: ProviderAdapter = {
  async generate(job, ctx) {
    if (!ctx.baseUrl) throw new Error('OpenDesign Cloud API origin required');
    const fetcher = ctx.fetcher === fetch ? publicProviderFetch : ctx.fetcher;
    const headers = { Authorization: `Bearer ${ctx.key}`, 'Content-Type': 'application/json' };
    const api = ctx.baseUrl + '/api/v1/media';
    const audio = job.modality === 'audio';
    let remoteId = job.remoteId;
    if (!remoteId) {
      let parameters: Record<string, unknown>;
      try {
        parameters = resolveGenerationParameters(job.model, job.parameters, !!ctx.references?.length);
        assertOpenDesignMediaRequestParameters(job.model, parameters, job.prompt);
        // Validate image parameter geometry before uploading reference bytes.
        if (job.modality === 'image') cloudImageParameters(parameters);
      } catch (error) {
        throw withErrorMeta(error instanceof Error ? error : new Error(String(error)), { upstreamCode: 'invalid_request', errorSource: 'local' });
      }
      const submitKey = job.submitIdempotencyKey ?? job.id;
      const inputs = audio ? [] : await uploadInputs(
        fetcher,
        api,
        headers,
        submitKey,
        ctx,
        resolveOpenDesignUploadConstraints(job, parameters),
      );
      await ctx.progress('submitting');
      const { endpoint, payload } = buildOpenDesignMediaRequest(job, parameters, inputs);
      // On the official AMR origin (`productionApi`), every submission enforces `Idempotency-Key`,
      // so retrying a transient network drop and waiting out HTTP 409 `request_in_progress` safely recovers
      // the original task ID without double-charging. Custom third-party origins are never auto-retried.
      let submitted: Record<string, unknown>;
      try {
        submitted = await retryIdempotentSubmit(
          async attempt => {
            if (attempt > 1) {
              await ctx.progress('submitting');
            }
            return apiJson(
              fetcher,
              api + endpoint,
              { method: 'POST', headers: { ...headers, ...mediaSubmitHeaders(ctx.baseUrl!, job.id, submitKey) }, body: JSON.stringify(payload), signal: ctx.signal },
              { timeoutMs: 90_000 },
            );
          },
          ctx.signal,
          {
            enabled: ctx.baseUrl === productionApi,
            onRetry: () => ctx.progress('reconnecting'),
          },
        );
      } catch (error) {
        if (ctx.baseUrl === productionApi && error instanceof ProviderError && error.status === 400 && error.upstreamCode === 'invalid_request') {
          if (error.invalidReason === 'model_unavailable') {
            throw new ProviderError(
              'This model is no longer available on OpenDesign Cloud. Refresh models or choose another model.',
              error.status,
              error.upstreamCode,
              error.errorSource,
              error.retryAfterMs,
              error.invalidParam,
              error.invalidReason,
            );
          }
          if (error.invalidReason === 'model_edits_unsupported') {
            throw new ProviderError(
              'This model does not support image editing.',
              error.status,
              error.upstreamCode,
              error.errorSource,
              error.retryAfterMs,
              error.invalidParam,
              error.invalidReason,
            );
          }
          if (error.invalidParam && error.invalidParam !== 'model') {
            throw new ProviderError(
              `OpenDesign Cloud rejected the "${error.invalidParam}" parameter for this model. Adjust your options and try again.`,
              error.status,
              error.upstreamCode,
              error.errorSource,
              error.retryAfterMs,
              error.invalidParam,
              error.invalidReason,
            );
          }
        }
        throw error;
      }
      if (typeof submitted.task_id !== 'string' || !/^[a-zA-Z0-9_-]{1,180}$/.test(submitted.task_id)) throw new Error('OpenDesign Cloud did not return a task ID');
      remoteId = submitted.task_id;
      await ctx.progress('submitted', remoteId);
    }
    if (!/^[a-zA-Z0-9_-]{1,180}$/.test(remoteId!)) throw new Error('Invalid Cloud task ID');
    const taskUrl = api + `/${audio ? 'audio' : job.modality === 'image' ? 'images' : 'videos'}/tasks/${remoteId}`;
    for (;;) {
      await delay(ctx.pollMs ?? 2000, undefined, { signal: ctx.signal });
      // The task is already paid for: a dropped poll connection must not discard its result.
      const result = await retryRead(() => apiJson(fetcher, taskUrl, { headers, signal: ctx.signal }), ctx.signal, 5, () => ctx.progress('reconnecting'), () => ctx.progress('generating'));
      ctx.signal.throwIfAborted();
      if (result.status === 'succeeded') {
        // Speech timestamps (character alignment or word timings) arrive beside the file.
        if (result.result && typeof result.result === 'object' && !Array.isArray(result.result) && JSON.stringify(result.result).length <= 2_000_000) await ctx.result?.(result.result);
        if (job.modality === 'video') {
          await ctx.progress('downloading');
          try {
            return [await retryRead(async () => {
              const response = await fetcher(taskUrl + '/content', { headers, redirect: 'error', signal: ctx.signal });
              if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.get('location')) return new URL(response.headers.get('location')!, taskUrl).href;
              if (!response.ok) {
                const upstreamCode = await readUpstreamErrorCode(response);
                const isExpired = response.status === 410 || upstreamCode === 'video_content_expired' || upstreamCode === 'video_task_not_found';
                throw new ProviderError(`OpenDesign Cloud content HTTP ${response.status}`, response.status, upstreamCode, isExpired ? 'api' : 'download');
              }
              return Buffer.from(await response.arrayBuffer());
            }, ctx.signal, 5, () => ctx.progress('reconnecting'), () => ctx.progress('downloading'))];
          } catch (error) {
            const status = (error as { status?: number }).status;
            const upstreamCode = (error as { upstreamCode?: string }).upstreamCode;
            const errorSource = (error as { errorSource?: string }).errorSource;
            if (errorSource === 'api' && (status === 410 || upstreamCode === 'video_content_expired' || upstreamCode === 'video_task_not_found')) {
              const code = upstreamCode ?? 'video_content_expired';
              await ctx.progress('remote_failed');
              await ctx.result?.({ error: { code } }, true);
              throw withErrorMeta(new Error(`OpenDesign Cloud video content expired (${code}); the remote task is terminal`, { cause: error }), { status, upstreamCode: code, errorSource: 'api' });
            }
            throw error;
          }
        }
        const urls = result.assets?.map((asset: any) => asset.url).filter((url: unknown) => typeof url === 'string');
        if (!urls?.length) throw new Error('OpenDesign Cloud completed without media output');
        return urls;
      }
      if (['failed', 'expired', 'cancelled', 'canceled'].includes(result.status)) {
        const code = resolveRemoteTaskUpstreamCode(result.status, result.error, 'expired');
        const retryable = typeof result.error?.retryable === 'boolean' ? result.error.retryable : undefined;
        await ctx.progress('remote_failed');
        await ctx.result?.({ error: { ...(code ? { code } : {}), ...(retryable !== undefined ? { retryable } : {}) } }, true);
        throw withErrorMeta(
          new Error(`OpenDesign Cloud task ${result.status}${code ? ` (${code})` : ''}; the remote task is terminal`),
          { upstreamCode: code, ...(retryable !== undefined ? { retryable } : {}) },
        );
      }
      if (!['queued', 'pending', 'running', 'processing', 'submitted'].includes(result.status)) throw new Error('OpenDesign Cloud returned an unknown task status');
      await ctx.progress('generating');
    }
  },
};
