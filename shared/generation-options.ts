import type { Model, Modality } from './gateway.ts';
import { isSfxModel, isSpeechModel } from './audio-kind.ts';
import { isGatewayProvider } from './provider-registry.ts';
import type { ParameterTier, StandardParameterKey } from '../packages/multimodal-models/src/schema.ts';
import {
  classifyParameterTier,
  mapWireKeyToStandard,
  PRIMARY_STANDARD_KEYS_BY_MODALITY,
} from '../packages/multimodal-models/src/normalize.ts';

export type { ParameterTier, StandardParameterKey };
export { classifyParameterTier, mapWireKeyToStandard, PRIMARY_STANDARD_KEYS_BY_MODALITY };

export type GenerationOption = {
  key: string; label: string; kind: 'choice' | 'number' | 'boolean' | 'text';
  choices?: { value: string | number; label: string; requires?: Record<string, string | number>; previewUrl?: string }[];
  default?: string | number | boolean; min?: number; max?: number; step?: number;
  presentation?: 'ratio' | 'count'; required?: boolean;
  /** Canonical cross-provider parameter key from `@openmotion/multimodal-models`. */
  standardKey?: StandardParameterKey;
  /** Display tier (`primary` quick controls vs collapsible `advanced` parameters). */
  tier?: ParameterTier;
  /** Stable UI ordering index. */
  uiOrder?: number;
  /** Optional provider parameter description for tooltips/help. */
  description?: string;
  /** The choices are suggestions: any other non-empty string is also accepted. */
  allowCustom?: boolean;
};
export type GenerationOptions = { delivery: 'provider' | 'prompt'; fields: GenerationOption[] };

/** Align every `GenerationOption` field with the SSOT canonical key & primary/advanced tier taxonomy. */
export function enrichGenerationOptionsWithSSOT(modality: Modality, options: GenerationOptions): GenerationOptions {
  return {
    delivery: options.delivery,
    fields: options.fields.map((field, index) => {
      const valueType = field.kind === 'choice'
        ? 'enum'
        : field.kind === 'number'
          ? (field.step !== undefined && field.step !== 1 ? 'number' : 'integer')
          : field.kind === 'boolean'
            ? 'boolean'
            : 'string';
      const standardKey = field.standardKey ?? mapWireKeyToStandard(field.key, modality, valueType);
      const tier = field.tier ?? classifyParameterTier(modality, field.key, standardKey, valueType);
      const uiOrder = field.uiOrder ?? index;
      if (field.standardKey === standardKey && field.tier === tier && field.uiOrder === uiOrder) return field;
      return {
        ...field,
        ...(standardKey ? { standardKey } : {}),
        tier,
        uiOrder,
      };
    }),
  };
}
const choice = (key: string, label: string, values: (string | number)[], value?: string | number, presentation?: GenerationOption['presentation']): GenerationOption => ({ key, label, kind: 'choice', choices: values.map(value => ({ value, label: String(value) })), default: value, presentation });
const number = (key: string, label: string, value?: number, min?: number, max?: number, step = 1): GenerationOption => ({ key, label, kind: 'number', default: value, min, max, step });
const toggle = (key: string, label: string, value = false): GenerationOption => ({ key, label, kind: 'boolean', default: value });
const text = (key: string, label: string, required = false): GenerationOption => ({ key, label, kind: 'text', required });

/** TODO(OPEND-5839): interim fallback until GET /api/v1/media/models?include_audio=true&expand=schema publishes verified TTS 2.0 voice enums (OPEND-6182).
 * OpenDesign speech voices published in the OpenDesign Cloud API docs (https://open-design.ai/help/cloud-api);
 * the first entry is the default. Other voice IDs pass through unchecked: the media API publishes no voice list.
 * Seed TTS 2.0 accepts only its 2.0 (`*_uranus_bigtts`) speakers; 1.0 speakers fail upstream with a resource mismatch. */
const cloudSpeechVoices: Record<string, { value: string; label: string; previewUrl?: string }[]> = {
  'byteplus-tts-2': [
    { value: 'zh_female_vv_uranus_bigtts', label: 'Vivi · Chinese female' },
    { value: 'zh_male_m191_uranus_bigtts', label: 'Kian · Chinese male' },
    { value: 'zh_female_xiaohe_uranus_bigtts', label: 'Mindy · Chinese female' },
    { value: 'zh_female_xiaoxue_uranus_bigtts', label: 'Lyla · Chinese female' },
    { value: 'zh_female_liuchangnv_uranus_bigtts', label: 'Pearl · Chinese female' },
    { value: 'zh_female_tianmeitaozi_uranus_bigtts', label: 'Freya · Chinese female' },
    { value: 'zh_female_yuanqi_uranus_bigtts', label: 'Daisy · Chinese female' },
    { value: 'en_female_stokie_uranus_bigtts', label: 'Stokie · English female' },
    { value: 'en_male_tim_uranus_bigtts', label: 'Tim · English male' },
    { value: 'en_female_jenny_uranus_bigtts', label: 'Jenny · English female' },
  ],
  'elevenlabs-v3': [
    ['21m00Tcm4TlvDq8ikWAM', 'Rachel · Female', 'https://storage.googleapis.com/eleven-public-prod/premade/voices/21m00Tcm4TlvDq8ikWAM/df6788f9-5c96-470d-8312-aab3b3d8f50a.mp3'],
    ['JBFqnCBsd6RMkjVDRZzb', 'George · Male', 'https://storage.googleapis.com/eleven-public-prod/premade/voices/JBFqnCBsd6RMkjVDRZzb/e6206d1a-0721-4787-aafb-06a6e705cac5.mp3'],
    ['EXAVITQu4vr4xnSDxMaL', 'Sarah · Female', 'https://storage.googleapis.com/eleven-public-prod/premade/voices/EXAVITQu4vr4xnSDxMaL/01a3e33c-6e99-4ee7-8543-ff2216a32186.mp3'],
    ['pNInz6obpgDQGcFmaJgB', 'Adam · Male', 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pNInz6obpgDQGcFmaJgB/d6905d7a-dd26-4187-bfff-1bd3a5ea7cac.mp3'],
    ['nPczCjzI2devNBz1zQrb', 'Brian · Male', 'https://storage.googleapis.com/eleven-public-prod/premade/voices/nPczCjzI2devNBz1zQrb/2dd3e72c-4fd3-42f1-93ea-abc5d4e5aa1d.mp3'],
    ['pFZP5JQG7iQjIQuC4Bku', 'Lily · Female', 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pFZP5JQG7iQjIQuC4Bku/89b68b35-b3dd-4348-a84a-a3c13a3c2b30.mp3'],
  ].map(([value, label, previewUrl]) => ({ value, label, previewUrl })),
};
const knownVoiceLabels = new Map<string, string>(
  Object.values(cloudSpeechVoices).flat().map(voice => [voice.value, voice.label.split('·')[0].trim()]),
);

/** Resolve a readable voice name for known built-in speech voices (independent of catalogue state). */
export function knownSpeechVoiceName(voiceId: unknown): string | undefined {
  if (typeof voiceId !== 'string' || !voiceId.trim()) return undefined;
  const trimmed = voiceId.trim();
  const matched = knownVoiceLabels.get(trimmed);
  if (matched) return matched;
  const kokoro = trimmed.match(/^([ab])([fm])_(.+)$/i);
  if (kokoro) return kokoro[3].charAt(0).toUpperCase() + kokoro[3].slice(1);
  return undefined;
}

/** Resolve the default built-in voice ID for a speech model ID when no override was supplied. */
export function defaultSpeechVoiceId(modelId?: string): string | undefined {
  if (!modelId) return undefined;
  const bare = modelId.includes(':') ? modelId.slice(modelId.indexOf(':') + 1) : modelId;
  if (Object.hasOwn(cloudSpeechVoices, bare)) return cloudSpeechVoices[bare]?.[0]?.value;
  if (bare === 'fal-ai/kokoro/american-english') return 'af_heart';
  return undefined;
}
const cloudSpeech = (model: Model) => ['opendesign', 'account'].includes(model.provider) && isSpeechModel(model);
// Own keys only: a model ID such as `constructor` must not resolve to an Object prototype member.
const checkedVoices = (model: Model) => Object.hasOwn(cloudSpeechVoices, model.modelId) ? cloudSpeechVoices[model.modelId] : undefined;
/** Phase 1 OPEND-5839: read compact server-published `schemaVoices` ONLY for speech models
 * without a verified interim list in `cloudSpeechVoices`, so newly onboarded speech models work out of
 * the box while keeping `byteplus-tts-2` shielded from the unfixed OPEND-6182 TTS 1.0 voice catalog bug. */
function schemaSpeechVoices(model: Model): { value: string; label: string }[] | undefined {
  const rawVoices = Array.isArray(model.schemaVoices) ? model.schemaVoices : undefined;
  if (!rawVoices) return undefined;
  const values = [...new Set(
    rawVoices
      .filter((v): v is string => typeof v === 'string')
      .map(v => v.trim())
      .filter(Boolean),
  )];
  if (!values.length) return undefined;
  return values.map(value => ({ value, label: knownSpeechVoiceName(value) ?? value }));
}
const resolvedCloudSpeechVoices = (model: Model) => checkedVoices(model) ?? schemaSpeechVoices(model);
/** Parameters a request starts from: the model's saved defaults, and for OpenDesign speech its first checked or schema-published voice.
 * The voice stays out of `model.defaults`, so Settings never shows or saves it as a user override. */
export function modelDefaults(model: Model): Record<string, unknown> {
  const voice = cloudSpeech(model) ? resolvedCloudSpeechVoices(model)?.[0]?.value : undefined;
  return voice ? { voice, ...model.defaults } : { ...model.defaults };
}

/** TODO(OPEND-5839): interim fallback until expand=schema expresses per-mode first-frame ratio constraints.
 * These Cloud models derive first-frame video geometry from the input image. */
export function usesInputImageRatio(model: Model, hasInputImage: boolean, parameters: Record<string, unknown> = {}): boolean {
  const images = { ...model.defaults, ...parameters }.images;
  const firstFrame = Array.isArray(images) && images.some(image => image && typeof image === 'object' && image.role === 'first_frame');
  return (hasInputImage || firstFrame) && model.modality === 'video' && ['opendesign', 'account'].includes(model.provider)
    && ['wan-2.7', 'doubao-seedance-2-5-260628', 'doubao-seedance-2-5-flash-261115'].includes(model.modelId);
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isOpenDesignMedia = (model: Model) => ['opendesign', 'account'].includes(model.provider);

function publishedStrings(raw: unknown, fallbackFirst = false): { values: string[]; default?: string } | undefined {
  const envelope = isRecord(raw) ? raw : undefined;
  const rawValues = Array.isArray(raw) ? raw : Array.isArray(envelope?.values) ? envelope.values : undefined;
  if (!rawValues) return undefined;
  const values = [...new Set(rawValues.filter((value): value is string => typeof value === 'string').map(value => value.trim()).filter(Boolean))];
  if (!values.length) return undefined;
  const rawDefault = typeof envelope?.default === 'string' ? envelope.default.trim() : undefined;
  const fallback = rawDefault && values.includes(rawDefault)
    ? rawDefault
    : fallbackFirst && Array.isArray(raw) ? values[0] : undefined;
  return { values, ...(fallback !== undefined ? { default: fallback } : {}) };
}

function publishedDurations(raw: unknown): { values: number[]; default?: number; contiguous: boolean } | undefined {
  const envelope = isRecord(raw) ? raw : undefined;
  const rawValues = Array.isArray(raw) ? raw : Array.isArray(envelope?.values) ? envelope.values : undefined;
  if (!rawValues) return undefined;
  const unique = [...new Set(rawValues.filter((value): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0))];
  if (!unique.length) return undefined;
  // Extract default before sorting since AMR places the default duration first (e.g. [5, 4, 6, ...]).
  const fallback = typeof envelope?.default === 'number' && unique.includes(envelope.default)
    ? envelope.default
    : Array.isArray(raw) ? unique[0] : undefined;
  const values = unique.sort((a, b) => a - b);
  const contiguous = values.length > 4 && values.every((v, i) => v === values[0] + i);
  return { values, ...(fallback !== undefined ? { default: fallback } : {}), contiguous };
}

type PublishedImageProfile = { aspect_ratio: string; resolution: string };
type PublishedImageProfiles = {
  profiles: PublishedImageProfile[];
  default?: PublishedImageProfile;
  legacyAliases?: Record<string, PublishedImageProfile>;
};

function parseProfileEnvelope(raw: unknown): PublishedImageProfiles | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.profiles)) return undefined;
  const seen = new Set<string>(), profiles: PublishedImageProfile[] = [];
  for (const item of raw.profiles) {
    if (!isRecord(item) || typeof item.aspect_ratio !== 'string' || !item.aspect_ratio.trim() || typeof item.resolution !== 'string' || !item.resolution.trim()) continue;
    const key = `${item.aspect_ratio}\0${item.resolution}`;
    if (seen.has(key)) continue;
    seen.add(key);
    profiles.push({ aspect_ratio: item.aspect_ratio, resolution: item.resolution });
  }
  if (!profiles.length) return undefined;
  const rawDefault = isRecord(raw.default) ? raw.default : undefined;
  const def = rawDefault && typeof rawDefault.aspect_ratio === 'string' && typeof rawDefault.resolution === 'string'
    ? profiles.find(p => p.aspect_ratio === rawDefault.aspect_ratio && p.resolution === rawDefault.resolution)
    : undefined;
  let legacyAliases: Record<string, PublishedImageProfile> | undefined;
  if (isRecord(raw.legacyAliases)) {
    const aliases: Record<string, PublishedImageProfile> = {};
    for (const [token, target] of Object.entries(raw.legacyAliases)) {
      if (!token.trim() || !isRecord(target) || typeof target.aspect_ratio !== 'string' || typeof target.resolution !== 'string') continue;
      const matched = profiles.find(p => p.aspect_ratio === target.aspect_ratio && p.resolution === target.resolution);
      if (matched) aliases[token] = matched;
    }
    if (Object.keys(aliases).length) legacyAliases = aliases;
  }
  return { profiles, ...(def ? { default: def } : {}), ...(legacyAliases ? { legacyAliases } : {}) };
}

function exactOperationImageProfiles(model: Model, isEdit = false): PublishedImageProfiles | undefined {
  if (!isOpenDesignMedia(model) || model.modality !== 'image' || !isRecord(model.nativeOptions?.profiles)) return undefined;
  const profiles = model.nativeOptions.profiles;
  return isEdit ? parseProfileEnvelope(profiles.edits) : parseProfileEnvelope(profiles.generations);
}

function publishedImageProfiles(model: Model, isEdit = false): PublishedImageProfiles | undefined {
  if (!isOpenDesignMedia(model) || model.modality !== 'image' || !isRecord(model.nativeOptions?.profiles)) return undefined;
  const profiles = model.nativeOptions.profiles;
  const primary = isEdit ? parseProfileEnvelope(profiles.edits) : parseProfileEnvelope(profiles.generations);
  return primary ?? parseProfileEnvelope(profiles.generations) ?? parseProfileEnvelope(profiles.edits);
}

function supportsAutoVideoDuration(model: Model): boolean {
  return model.modality === 'video' && (
    model.nativeOptions?.supports_auto_duration === true
    || (Array.isArray((model.nativeOptions?.durations as { values?: unknown[] } | undefined)?.values)
      && (model.nativeOptions!.durations as { values: unknown[] }).values.includes(-1))
    || (Array.isArray(model.nativeOptions?.durations) && model.nativeOptions!.durations.includes(-1))
  );
}

/** Shared AMR-aligned check for OpenDesign image `size`, using the exact operation's profile envelope without cross-operation fallback. */
function openDesignImageSizeError(
  model: Model,
  size: unknown,
  opProfiles: PublishedImageProfiles | undefined,
): string | undefined {
  if (typeof size !== 'string' || !size.trim()) {
    return 'parameters.size must be a non-empty string.';
  }
  const publishedSizes = publishedStrings(model.nativeOptions?.sizes);
  if (publishedSizes && !publishedSizes.values.includes(size)) {
    const hint = opProfiles ? ' (or use aspect_ratio and resolution)' : '';
    return `Size ${size} is not supported for ${model.id}. Supported sizes: ${publishedSizes.values.join(', ')}${hint}.`;
  }
  if (opProfiles) {
    if (opProfiles.legacyAliases) {
      if (!Object.hasOwn(opProfiles.legacyAliases, size)) {
        return `Size ${size} is not supported for ${model.id}. Supported sizes: ${Object.keys(opProfiles.legacyAliases).join(', ')} (or use aspect_ratio and resolution).`;
      }
    } else {
      return `Model ${model.id} requires aspect_ratio and resolution instead of legacy size.`;
    }
  }
  if (!publishedSizes && !opProfiles) {
    if (model.modelId === 'seedream-5.0-flash' && !['1K', '1.5K', '2K'].includes(size)) {
      return `Size ${size} is not supported for ${model.id}. Supported sizes: 1K, 1.5K, 2K.`;
    }
    if (model.modelId === 'seedream-5.5' && !['1K', '2K'].includes(size)) {
      return `Size ${size} is not supported for ${model.id}. Supported sizes: 1K, 2K.`;
    }
  }
  return undefined;
}

/** Normalize shorthand resolution labels such as "2k" / "4k" to uppercase for consistent UI display. */
export function formatResolutionLabel(text: string): string {
  return /^\d+k$/i.test(text) ? text.toUpperCase() : text;
}

/** Published resolutions valid for a chosen image aspect ratio, when the catalogue publishes profile pairs. */
export function compatibleImageResolutions(model: Model, aspectRatio: unknown, hasInputImage = false): string[] | undefined {
  const envelope = publishedImageProfiles(model, hasInputImage);
  if (!envelope || typeof aspectRatio !== 'string' || !aspectRatio.trim()) return undefined;
  return [...new Set(envelope.profiles.filter(p => p.aspect_ratio === aspectRatio).map(p => p.resolution))];
}

function hasMultiRatioProfiles(imageProfiles: PublishedImageProfiles | undefined): boolean {
  return Boolean(imageProfiles && new Set(imageProfiles.profiles.map(p => p.aspect_ratio)).size > 1);
}

function seedreamSizes(model: Model): { values: string[]; default: string } {
  const published = publishedStrings(model.nativeOptions?.sizes);
  if (published) return { values: published.values, default: published.default ?? published.values[0] };
  const values = model.modelId === 'seedream-5.0-flash' ? ['1K', '1.5K', '2K'] : ['1K', '2K'];
  return { values, default: '1K' };
}

/** Reject unsupported geometry/output fields on fixed-shape OpenDesign image models BEFORE any profile
 * auto-completion or pair-required checks so callers never receive contradictory error messages.
 * Defers to live catalogue `profiles` once the backend publishes multi-ratio output profiles for a model. */
function assertUnsupportedFixedOpenDesignImageParameters(
  model: Model,
  resolved: Record<string, unknown>,
  imageProfiles: PublishedImageProfiles | undefined,
  opProfiles: PublishedImageProfiles | undefined,
): boolean {
  if (!isOpenDesignMedia(model) || model.modality !== 'image' || hasMultiRatioProfiles(imageProfiles)) return false;
  if (/^gpt-image-2\.6-/.test(model.modelId)) {
    const unsupported = ['output', 'aspect_ratio', 'resolution', 'size', 'image_size', 'ratio'].filter(key => resolved[key] !== undefined);
    if (unsupported.length) {
      const published = publishedStrings(model.nativeOptions?.quality);
      const qualities = sortQualityValues(published?.values ?? [...qualityChoiceOrder]).join('|');
      throw new Error(`Model ${model.id} does not support ${unsupported.join(', ')}. Supported parameters: quality (${qualities}) and optional background ("transparent").`);
    }
    return true;
  }
  if (model.modelId === 'seedream-5.0-flash' || model.modelId === 'seedream-5.5') {
    const unsupported = ['output', 'aspect_ratio', 'resolution', 'background', 'image_size', 'ratio'].filter(key => resolved[key] !== undefined);
    if (unsupported.length) {
      const sizes = seedreamSizes(model).values.join('|');
      throw new Error(`Model ${model.id} does not support ${unsupported.join(', ')}. Supported parameters: size (${sizes}).`);
    }
    if (resolved.size !== undefined) {
      const sizeError = openDesignImageSizeError(model, resolved.size, opProfiles);
      if (sizeError) throw new Error(sizeError);
    }
    return true;
  }
  return false;
}

/** Fail-fast check for unsupported geometry/output fields and legacy size aliases on OpenDesign image models before queueing remote jobs. */
function assertOpenDesignImageParameters(
  model: Model,
  resolved: Record<string, unknown>,
  imageProfiles: PublishedImageProfiles | undefined,
  opProfiles: PublishedImageProfiles | undefined,
) {
  if (!isOpenDesignMedia(model) || model.modality !== 'image') return;
  if (assertUnsupportedFixedOpenDesignImageParameters(model, resolved, imageProfiles, opProfiles)) return;
  if (resolved.output !== undefined) {
    const out = resolved.output;
    const extraKeys = isRecord(out) ? Object.keys(out).filter(key => key !== 'aspect_ratio' && key !== 'resolution') : [];
    if (!isRecord(out) || extraKeys.length > 0 || typeof out.aspect_ratio !== 'string' || !out.aspect_ratio.trim()
      || typeof out.resolution !== 'string' || !out.resolution.trim()) {
      throw new Error('parameters.output must be an object with non-empty aspect_ratio and resolution strings.');
    }
    if (imageProfiles && !imageProfiles.profiles.some(p => p.aspect_ratio === out.aspect_ratio && p.resolution === out.resolution)) {
      const available = imageProfiles.profiles.map(p => `${p.aspect_ratio}/${p.resolution}`).join(', ');
      throw new Error(`Output profile ${out.aspect_ratio} / ${out.resolution} is not available for this model (available: ${available}).`);
    }
  }
  if (resolved.size !== undefined) {
    const sizeError = openDesignImageSizeError(model, resolved.size, opProfiles);
    if (sizeError) throw new Error(sizeError);
  }
}

/** Resolve defaults without carrying a text-to-video ratio into a first-frame request,
 * and complete published OpenDesign image (aspect_ratio, resolution) output profile pairs. */
export function resolveGenerationParameters(model: Model, parameters: Record<string, unknown>, hasInputImage = false): Record<string, unknown> {
  const resolved = { ...modelDefaults(model), ...parameters };
  if (usesInputImageRatio(model, hasInputImage, parameters)) {
    // An explicit fixed ratio is a conflicting instruction, not a default to silently replace.
    if (parameters.ratio !== undefined && parameters.ratio !== 'adaptive') throw new Error('First-frame video follows the input image ratio. Remove parameters.ratio or set it to "adaptive".');
    if (resolved.ratio !== 'adaptive') delete resolved.ratio;
  }
  if (isOpenDesignMedia(model) && model.modality === 'video') {
    const ratios = publishedStrings(model.nativeOptions?.ratios, true);
    if (resolved.ratio !== undefined && parameters.ratio === undefined) {
      if (typeof resolved.ratio !== 'string' || !resolved.ratio.trim() || (ratios && !ratios.values.includes(resolved.ratio))) {
        delete resolved.ratio;
      }
    }
    const resolutions = publishedStrings(model.nativeOptions?.resolutions, true);
    if (resolved.resolution !== undefined && parameters.resolution === undefined) {
      if (typeof resolved.resolution !== 'string' || !resolved.resolution.trim() || (resolutions && !resolutions.values.includes(resolved.resolution))) {
        delete resolved.resolution;
      }
    }
    const durations = publishedDurations(model.nativeOptions?.durations);
    const autoAllowed = resolved.duration === -1 && supportsAutoVideoDuration(model);
    if (resolved.duration !== undefined && parameters.duration === undefined && !autoAllowed) {
      const validBasic = typeof resolved.duration === 'number' && Number.isInteger(resolved.duration) && resolved.duration > 0;
      if (!validBasic || (durations && !durations.values.includes(resolved.duration as number))) {
        delete resolved.duration;
      }
    }
  }
  if (isOpenDesignMedia(model) && model.modality === 'audio' && !isSpeechModel(model) && !isSfxModel(model)) {
    // Let an explicit per-request duration or music_length_ms override a saved default of the other unit
    // instead of triggering a false conflict when both are not supplied together.
    if (parameters.music_length_ms !== undefined && parameters.duration === undefined) {
      delete resolved.duration;
    } else if (parameters.duration !== undefined && parameters.music_length_ms === undefined) {
      delete resolved.music_length_ms;
    }
  }
  const isEdit = hasInputImage || (Array.isArray(resolved.images) && resolved.images.length > 0);
  const imageProfiles = publishedImageProfiles(model, isEdit);
  const opImageProfiles = exactOperationImageProfiles(model, isEdit);
  if (isOpenDesignMedia(model) && model.modality === 'image') {
    if (resolved.size !== undefined && parameters.size === undefined && openDesignImageSizeError(model, resolved.size, opImageProfiles)) {
      delete resolved.size;
    }
    // Validate fixed-shape models (gpt-image-2.6-*, seedream-5.0-flash, seedream-5.5) first so unsupported
    // aspect_ratio/resolution/size inputs never fall through to contradictory pair-required or profile-completion errors.
    if (assertUnsupportedFixedOpenDesignImageParameters(model, resolved, imageProfiles, opImageProfiles)) {
      return resolved;
    }
    if (resolved.size !== undefined && resolved.output !== undefined) throw new Error('Cannot combine size with output.');
    if (imageProfiles && (resolved.aspect_ratio !== undefined || resolved.resolution !== undefined)) {
      if (resolved.size !== undefined) throw new Error('Cannot combine size with aspect_ratio or resolution.');
      if (resolved.output !== undefined) throw new Error('Cannot combine output with aspect_ratio or resolution.');
      if (resolved.aspect_ratio !== undefined) {
        const validRatio = typeof resolved.aspect_ratio === 'string' && imageProfiles.profiles.some(p => p.aspect_ratio === resolved.aspect_ratio);
        if (!validRatio) {
          if (parameters.aspect_ratio !== undefined) {
            const availableRatios = [...new Set(imageProfiles.profiles.map(p => p.aspect_ratio))].join(', ');
            throw new Error(`Aspect ratio ${String(resolved.aspect_ratio)} is not available for this model (available: ${availableRatios}).`);
          }
          delete resolved.aspect_ratio;
        }
      }
      if (resolved.resolution !== undefined) {
        const validRes = typeof resolved.resolution === 'string' && imageProfiles.profiles.some(p => p.resolution === resolved.resolution);
        if (!validRes) {
          if (parameters.resolution !== undefined) {
            const availableResolutions = [...new Set(imageProfiles.profiles.map(p => p.resolution))].join(', ');
            throw new Error(`Resolution ${String(resolved.resolution)} is not available for this model (available: ${availableResolutions}).`);
          }
          delete resolved.resolution;
        }
      }
      const hasRatio = resolved.aspect_ratio !== undefined, hasResolution = resolved.resolution !== undefined;
      if (hasRatio && hasResolution) {
        if (!imageProfiles.profiles.some(p => p.aspect_ratio === resolved.aspect_ratio && p.resolution === resolved.resolution)) {
          if (parameters.aspect_ratio !== undefined || parameters.resolution !== undefined) {
            const availableForRatio = [...new Set(imageProfiles.profiles.filter(p => p.aspect_ratio === resolved.aspect_ratio).map(p => p.resolution))].join(', ');
            throw new Error(`Resolution ${String(resolved.resolution)} is not available for aspect ratio ${String(resolved.aspect_ratio)}${availableForRatio ? ` (available: ${availableForRatio})` : ''}.`);
          }
          delete resolved.aspect_ratio;
          delete resolved.resolution;
        }
      } else if (hasRatio) {
        const matching = imageProfiles.profiles.filter(p => p.aspect_ratio === resolved.aspect_ratio);
        const preferred = matching.find(p => p.resolution === imageProfiles.default?.resolution) ?? matching[0];
        if (preferred) resolved.resolution = preferred.resolution;
      } else if (hasResolution) {
        const matching = imageProfiles.profiles.filter(p => p.resolution === resolved.resolution);
        const preferred = matching.find(p => p.aspect_ratio === imageProfiles.default?.aspect_ratio) ?? matching[0];
        if (preferred) resolved.aspect_ratio = preferred.aspect_ratio;
      }
    } else if (!imageProfiles && (resolved.aspect_ratio !== undefined || resolved.resolution !== undefined)) {
      if (resolved.size !== undefined) throw new Error('Cannot combine size with aspect_ratio or resolution.');
      if (resolved.output !== undefined) throw new Error('Cannot combine output with aspect_ratio or resolution.');
      if (typeof resolved.aspect_ratio !== 'string' || !resolved.aspect_ratio.trim() || typeof resolved.resolution !== 'string' || !resolved.resolution.trim()) {
        throw new Error(model.provider === 'account'
          ? 'OpenDesign account image requests require both aspect_ratio and resolution together.'
          : 'OpenDesign Cloud image requests require both aspect_ratio and resolution together, or an explicit output object.');
      }
    }
    assertOpenDesignImageParameters(model, resolved, imageProfiles, opImageProfiles);
  }
  return resolved;
}

function sortResolutions(values: string[]): string[] {
  return values
    .map((value, idx) => {
      const match = /^(\d+)p$/i.exec(value);
      return { value, idx, rank: match ? Number(match[1]) : Number.POSITIVE_INFINITY };
    })
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .map(item => item.value);
}

// TODO(OPEND-5839): interim fallbacks until AMR publishes capabilities/schema audio state for all video models.
const seedance25Models = new Set(['doubao-seedance-2-5-260628', 'doubao-seedance-2-5-flash-261115']);
const alwaysOnVideoAudioModels = new Set(['wan-2.7', 'magi-2']);

function parseAudioBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (['true', 'on', 'with_audio', 'yes', '1'].includes(normalized)) return true;
  if (['false', 'off', 'without_audio', 'no', '0'].includes(normalized)) return false;
  return undefined;
}

function publishedAudioValues(raw: unknown): { values: boolean[]; default?: boolean } | undefined {
  if (isRecord(raw) && raw.const !== undefined) {
    const parsed = parseAudioBoolean(raw.const);
    return parsed !== undefined ? { values: [parsed], default: parsed } : undefined;
  }
  if (isRecord(raw) && Array.isArray(raw.enum)) {
    const values = [...new Set(raw.enum.map(parseAudioBoolean).filter((v): v is boolean => v !== undefined))];
    if (!values.length) return undefined;
    const def = parseAudioBoolean(raw.default);
    return { values, ...(def !== undefined ? { default: def } : {}) };
  }
  const envelope = publishedStrings(raw, true);
  if (!envelope) return undefined;
  const values = [...new Set(envelope.values.map(parseAudioBoolean).filter((v): v is boolean => v !== undefined))];
  if (!values.length) return undefined;
  const def = envelope.default !== undefined ? parseAudioBoolean(envelope.default) : undefined;
  return { values, ...(def !== undefined ? { default: def } : {}) };
}

function publishedAudioToggle(model: Model): { default: boolean } | undefined {
  const published = publishedAudioValues(model.nativeOptions?.audio);
  if (published) {
    return published.values.length >= 2 ? { default: published.default ?? true } : undefined;
  }
  if (seedance25Models.has(model.modelId)) return { default: true };
  return undefined;
}

/** Whether an OpenDesign Cloud/account video model permanently generates native audio with no toggle. */
export function videoAudioAlwaysOn(model: Model): boolean {
  if (!isOpenDesignMedia(model) || model.modality !== 'video') return false;
  const published = publishedAudioValues(model.nativeOptions?.audio);
  if (published) return published.values.length === 1 && published.values[0] === true;
  return alwaysOnVideoAudioModels.has(model.modelId);
}

/** Whether an OpenDesign Cloud/account video model enables native audio when `generate_audio` is omitted. */
export function defaultVideoAudioEnabled(model: Model): boolean {
  return isOpenDesignMedia(model) && model.modality === 'video'
    && (publishedAudioToggle(model)?.default === true || videoAudioAlwaysOn(model));
}

const qualityChoiceOrder = ['low', 'medium', 'high'] as const;

function sortQualityValues(values: string[]): string[] {
  return [...values].sort((a, b) => {
    const ia = qualityChoiceOrder.indexOf(a as (typeof qualityChoiceOrder)[number]);
    const ib = qualityChoiceOrder.indexOf(b as (typeof qualityChoiceOrder)[number]);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return 0;
  });
}

/** TODO(OPEND-5839): interim fallback until expand=schema publishes background/profiles for GPT Image 2.6 & Seedream.
 * The fields each production OpenDesign image model honours, measured 2026-11-20 ("OpenDesign API image model
 * capabilities, tested"). GPT Image 2.6 ignores sizes and ratios; Seedream rejects any ratio but 1:1, so neither
 * shows one. `background` offers only "transparent", the value background removal sends. */
function openDesignImageFields(model: Model): GenerationOption[] | undefined {
  if (/^gpt-image-2\.6-/.test(model.modelId)) {
    const published = publishedStrings(model.nativeOptions?.quality);
    const values = sortQualityValues(published?.values ?? [...qualityChoiceOrder]);
    return [
      choice('quality', 'Quality', values, published?.default ?? 'low'),
      { ...choice('background', 'Background', []), choices: [{ value: 'transparent', label: 'Transparent' }] },
    ];
  }
  if (model.modelId === 'seedream-5.0-flash' || model.modelId === 'seedream-5.5') {
    const sizes = seedreamSizes(model);
    return [choice('size', 'Resolution', sizes.values, sizes.default)];
  }
  return undefined;
}

/** Exact endpoint profiles, checked 2026-11-15. Sources: docs/generation-options.md.
 * An unknown catalogue model deliberately gets no guessed schema. */
export function generationOptions(model: Model, hasInputImage = false): GenerationOptions | undefined {
  const endpoint = `${model.provider}:${model.modelId}`;
  if (endpoint === 'codex:image-generation' && model.modality === 'image') return enrichGenerationOptionsWithSSOT('image', { delivery: 'prompt', fields: [
    choice('aspect_ratio', 'Aspect ratio', ['1:1', '4:3', '3:4', '16:9', '9:16'], undefined, 'ratio'),
    choice('background', 'Background', ['opaque', 'transparent']),
  ] });
  let fields: GenerationOption[] | undefined;
  if (endpoint === 'atlascloud:google/nano-banana-2/text-to-image' && model.modality === 'image') fields = [
    choice('aspect_ratio', 'Aspect ratio', ['1:1', '3:2', '2:3', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'], undefined, 'ratio'),
    choice('resolution', 'Resolution', ['1k', '2k', '4k']), choice('output_format', 'Output format', ['default', 'png', 'jpeg']),
    choice('thinking_level', 'Thinking level', ['default', 'minimal', 'high']), toggle('enable_web_search', 'Web search'), number('seed', 'Seed', -1),
  ];
  if (endpoint === 'atlascloud:bytedance/seedance-2.0/text-to-video' && model.modality === 'video') fields = [
    choice('ratio', 'Aspect ratio', ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'], undefined, 'ratio'),
    { ...choice('resolution', 'Resolution', []), choices: ['480p', '720p', '720p-SR', '1080p', '1080p-SR', '1440p-SR', '4k'].map(value => ({ value, label: value, ...(value === '4k' ? { requires: { ratio: '16:9' } } : {}) })) },
    choice('duration', 'Duration (seconds)', [-1, ...Array.from({ length: 12 }, (_, i) => i + 4)], 5),
    toggle('generate_audio', 'Generate audio', true), choice('bitrate_mode', 'Bitrate', ['standard', 'high']), number('seed', 'Seed'),
  ];
  if (endpoint === 'atlascloud:suno/chirp-v4' && model.modality === 'audio') fields = [toggle('instrumental', 'Instrumental only'), choice('vocal_gender', 'Vocal gender', ['Male', 'Female'])];
  if (endpoint === 'fal:fal-ai/flux/schnell' && model.modality === 'image') fields = [
    { ...choice('image_size', 'Image size', [], 'landscape_4_3', 'ratio'), choices: [
      ['square_hd', '1:1 HD'], ['square', '1:1'], ['portrait_4_3', '3:4'], ['portrait_16_9', '9:16'], ['landscape_4_3', '4:3'], ['landscape_16_9', '16:9'],
    ].map(([value, label]) => ({ value, label })) },
    { ...number('num_images', 'Output count', 1, 1, 4), presentation: 'count' }, choice('output_format', 'Output format', ['jpeg', 'png'], 'jpeg'), number('seed', 'Seed'),
  ];
  if (endpoint === 'fal:fal-ai/wan/v2.2-a14b/text-to-video' && model.modality === 'video') fields = [
    choice('aspect_ratio', 'Aspect ratio', ['16:9', '9:16', '1:1'], '16:9', 'ratio'), choice('resolution', 'Resolution', ['480p', '580p', '720p'], '720p'),
    number('num_frames', 'Frames', 81, 17, 161), number('frames_per_second', 'Frames per second', 16, 4, 60),
    toggle('enable_prompt_expansion', 'Expand prompt'), text('negative_prompt', 'Negative prompt'), number('seed', 'Seed'),
  ];
  if (endpoint === 'fal:fal-ai/kokoro/american-english' && model.modality === 'audio') fields = [
    choice('voice', 'Speech voice', ['af_heart', 'af_alloy', 'af_aoede', 'af_bella', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky', 'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa'], 'af_heart'),
    number('speed', 'Speech speed', 1, undefined, undefined, 0.1),
  ];
  if (endpoint === 'fal:fal-ai/elevenlabs/sound-effects/v2' && model.modality === 'audio') fields = [
    number('duration_seconds', 'Duration (seconds)', undefined, 0.5, 22, 0.5),
    toggle('loop', 'Seamless loop'),
  ];
  // TODO(OPEND-5839): interim fallback until audio_sound_effects publishes parameter schema instead of `{}`.
  if (isOpenDesignMedia(model) && model.modality === 'audio' && isSfxModel(model)) fields = [
    number('duration_seconds', 'Duration (seconds)', undefined, 0.5, 30, 0.5),
    toggle('loop', 'Seamless loop'),
    number('prompt_influence', 'Prompt influence', 0.3, 0, 1, 0.05),
  ];
  const publishedForFixed = isOpenDesignMedia(model) && model.modality === 'image' ? publishedImageProfiles(model, hasInputImage) : undefined;
  const fixedImageFields = isOpenDesignMedia(model) && model.modality === 'image' && !hasMultiRatioProfiles(publishedForFixed)
    ? openDesignImageFields(model)
    : undefined;
  if (fixedImageFields) fields = fixedImageFields;
  // Cloud and account image models publish output profile pairs (`profiles`), legacy `sizes`, and optional `quality`.
  else if (isOpenDesignMedia(model) && model.modality === 'image') {
    const imageFields: GenerationOption[] = [];
    const profiles = publishedForFixed;
    if (profiles) {
      const ratios = [...new Set(profiles.profiles.map(p => p.aspect_ratio))];
      const resolutions = [...new Set(profiles.profiles.map(p => p.resolution))];
      if (ratios.length) imageFields.push(choice('aspect_ratio', 'Aspect ratio', ratios, profiles.default?.aspect_ratio, 'ratio'));
      if (resolutions.length) imageFields.push(choice('resolution', 'Resolution', resolutions, profiles.default?.resolution));
    } else {
      const sizes = publishedStrings(model.nativeOptions?.sizes);
      if (sizes) {
        const resolutionTiers = sizes.values.every(value => /^\d+(?:\.\d+)?K$/i.test(value));
        imageFields.push(choice('size', resolutionTiers ? 'Resolution' : 'Image size', sizes.values, sizes.default));
      }
    }
    const quality = publishedStrings(model.nativeOptions?.quality);
    if (quality) imageFields.push(choice('quality', 'Quality', sortQualityValues(quality.values), quality.default));
    // TODO(OPEND-5839): interim fallback until GPT Image 2.6 publishes background="transparent" in schema.
    if (/^gpt-image-2\.6-/.test(model.modelId)) {
      imageFields.push({ ...choice('background', 'Background', []), choices: [{ value: 'transparent', label: 'Transparent' }] });
    }
    if (imageFields.length) fields = imageFields;
  }
  // Cloud and account video models publish allowed ratios, resolutions and integer durations via `capabilities`.
  if (isOpenDesignMedia(model) && model.modality === 'video') {
    const videoFields: GenerationOption[] = [];
    const ratios = publishedStrings(model.nativeOptions?.ratios, true);
    if (ratios) videoFields.push(choice('ratio', 'Aspect ratio', ratios.values, ratios.default, 'ratio'));
    const resolutions = publishedStrings(model.nativeOptions?.resolutions, true);
    if (resolutions) videoFields.push(choice('resolution', 'Resolution', sortResolutions(resolutions.values), resolutions.default));
    const durations = publishedDurations(model.nativeOptions?.durations);
    if (durations) {
      videoFields.push(
        durations.contiguous
          ? number('duration', 'Duration (seconds)', durations.default, durations.values[0], durations.values.at(-1)!, 1)
          : choice('duration', 'Duration (seconds)', durations.values, durations.default),
      );
    }
    const audio = publishedAudioToggle(model);
    if (audio) videoFields.push(toggle('generate_audio', 'Generate audio', audio.default));
    if (videoFields.length) fields = videoFields;
  }
  // Speech models use verified interim voices first (shielding byteplus-tts-2 until OPEND-6182), then server expand=schema voices for newly onboarded models.
  if (cloudSpeech(model)) { const voices = resolvedCloudSpeechVoices(model); fields = [voices ? { key: 'voice', label: 'Speech voice', kind: 'choice', choices: voices, default: voices[0].value, allowCustom: true } : text('voice', 'Voice ID', true)]; }
  // TODO(OPEND-5839): interim fallback until audio_music publishes duration range in schema instead of `{}`.
  // Both account (`--duration`) and Cloud API (`duration` -> `music_length_ms`) accept whole-second music durations.
  // Dedicated sound-effects models (e.g. elevenlabs-sound-v3) use /audio/sound-effects with duration_seconds/loop/prompt_influence instead.
  if (isOpenDesignMedia(model) && model.modality === 'audio' && !isSpeechModel(model) && !isSfxModel(model)) {
    const isElevenLabsMusic = /^elevenlabs-music/i.test(model.modelId);
    fields = [isElevenLabsMusic
      ? number('duration', 'Duration (seconds)', undefined, 3, 300)
      : number('duration', 'Duration (seconds)', undefined, 1)];
  }
  // OpenAI-compatible audio endpoints (`compatibleProvider` in gateway/service.ts) require a non-empty `voice` for all audio models.
  if (model.modality === 'audio' && model.provider !== 'account' && !isGatewayProvider(model.provider)) {
    fields = [text('voice', 'Voice ID', true)];
  }
  return fields ? enrichGenerationOptionsWithSSOT(model.modality, { delivery: 'provider', fields }) : undefined;
}

function formatInvalidOptionError(field: GenerationOption): string {
  const base = `Invalid ${field.label}: ${field.key}`;
  if (field.kind === 'choice' && field.choices?.length) {
    return `${base} (allowed: ${field.choices.map(c => String(c.value)).join(', ')})`;
  }
  if (field.kind === 'boolean') return `${base} (expected boolean)`;
  if (field.kind === 'text') return `${base} (expected non-empty string)`;
  if (field.kind === 'number') {
    const typeLabel = field.step === 1 ? 'integer' : 'number';
    if (field.min !== undefined && field.max !== undefined) return `${base} (expected ${typeLabel} between ${field.min} and ${field.max})`;
    if (field.min !== undefined) return `${base} (expected ${typeLabel} >= ${field.min})`;
    if (field.max !== undefined) return `${base} (expected ${typeLabel} <= ${field.max})`;
    return `${base} (expected ${typeLabel})`;
  }
  return base;
}

/** Validate maintained fields; preserve the advanced provider-native escape hatch. */
export function validateGenerationOptions(
  model: Model,
  parameters: Record<string, unknown>,
  hasInputImage = false,
  resolvedOptions?: GenerationOptions,
) {
  const isEdit = hasInputImage || (Array.isArray(parameters.images) && parameters.images.length > 0);
  const schema = generationOptions(model, isEdit) ?? resolvedOptions ?? model.generationOptions;
  for (const field of schema?.fields ?? []) {
    const value = parameters[field.key];
    if (value === undefined) {
      if (field.required) {
        if (field.key === 'voice' && model.modality === 'audio' && model.provider !== 'account' && !isGatewayProvider(model.provider)) {
          throw new Error(`${field.label} is required (set parameters.voice, e.g. "alloy" or your provider's voice ID)`);
        }
        throw new Error(`${field.label} is required`);
      }
      continue;
    }
    // fal also accepts custom dimensions; the quick picker is only a subset.
    if (field.key === 'image_size' && value && typeof value === 'object' && !Array.isArray(value)) {
      const { width, height } = value as Record<string, unknown>;
      if ([width, height].every(n => typeof n === 'number' && Number.isInteger(n) && n > 0)) continue;
    }
    if (field.allowCustom && typeof value === 'string' && value.trim() && !field.choices?.some(c => c.value === value)) continue;
    // Allow auto duration (-1) when the backend explicitly advertises supports_auto_duration or includes -1 in durations.
    if (field.key === 'duration' && value === -1 && supportsAutoVideoDuration(model)) {
      continue;
    }
    const valid = field.kind === 'choice' ? field.choices?.some(c => c.value === value)
      : field.kind === 'boolean' ? typeof value === 'boolean'
      : field.kind === 'text' ? typeof value === 'string' && (!field.required || !!value.trim())
      : typeof value === 'number' && Number.isFinite(value) && (field.step !== 1 || Number.isInteger(value)) && (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max);
    if (!valid) throw new Error(formatInvalidOptionError(field));
    const requires = field.choices?.find(c => c.value === value)?.requires;
    if (requires) for (const [key, required] of Object.entries(requires)) {
      if (parameters[key] !== required) throw new Error(`${field.label} ${value} requires ${key} ${required}`);
    }
  }
  if (videoAudioAlwaysOn(model) && parameters.generate_audio === false) {
    throw new Error(`Model ${model.id} permanently generates native audio and does not support generate_audio=false.`);
  }
  const imageProfiles = publishedImageProfiles(model, isEdit);
  const opImageProfiles = exactOperationImageProfiles(model, isEdit);
  assertOpenDesignImageParameters(model, parameters, imageProfiles, opImageProfiles);
  if (imageProfiles && typeof parameters.aspect_ratio === 'string' && typeof parameters.resolution === 'string') {
    if (!imageProfiles.profiles.some(p => p.aspect_ratio === parameters.aspect_ratio && p.resolution === parameters.resolution)) {
      const availableForRatio = [...new Set(imageProfiles.profiles.filter(p => p.aspect_ratio === parameters.aspect_ratio).map(p => p.resolution))].join(', ');
      throw new Error(`Resolution ${parameters.resolution} is not available for aspect ratio ${parameters.aspect_ratio}${availableForRatio ? ` (available: ${availableForRatio})` : ''}.`);
    }
  }
}

/** Validate OpenDesign (account + Cloud) request-level media guards shared by pre-queue `submit()`, dry-run preflight, and both adapters. */
export function assertOpenDesignMediaRequestParameters(
  model: Model,
  resolvedParameters: Record<string, unknown>,
  prompt: string,
): void {
  if (!isOpenDesignMedia(model)) return;
  const audio = model.modality === 'audio';
  const speech = audio && isSpeechModel(model);
  const music = audio && !speech;
  const soundEffects = music && isSfxModel(model);
  if (model.provider === 'account' && resolvedParameters.images !== undefined) {
    throw new Error('Account reference images must use pinned references');
  }
  if (music && resolvedParameters.voice !== undefined) {
    throw new Error(
      model.provider === 'account'
        ? 'Unsupported account model parameter: voice is only supported for speech models'
        : 'Unsupported model parameter: voice is only supported for speech models',
    );
  }
  if (soundEffects) {
    if (prompt.trim().length > 450) {
      throw new Error('Sound effects prompt must be at most 450 characters');
    }
    const wrongDurationKeys = ['duration', 'music_length_ms'].filter(key => resolvedParameters[key] !== undefined);
    if (wrongDurationKeys.length) {
      throw new Error(`Model ${model.id} uses parameters.duration_seconds (0.5–30), not ${wrongDurationKeys.join(', ')}.`);
    }
  }
  if (music && !soundEffects) {
    if (!prompt.trim()) {
      throw new Error('Music generation requires a non-empty prompt');
    }
    if (resolvedParameters.duration_seconds !== undefined) {
      throw new Error(`Model ${model.id} uses parameters.duration (seconds) or parameters.music_length_ms, not duration_seconds.`);
    }
    if (resolvedParameters.duration !== undefined && resolvedParameters.music_length_ms !== undefined) {
      throw new Error('Cannot combine duration with music_length_ms for music generation.');
    }
    if (resolvedParameters.music_length_ms !== undefined) {
      const ms = resolvedParameters.music_length_ms;
      if (typeof ms !== 'number' || !Number.isInteger(ms) || ms <= 0) {
        throw new Error('Invalid Music length: music_length_ms (expected positive integer milliseconds).');
      }
      if (/^elevenlabs-music/i.test(model.modelId) && (ms < 3_000 || ms > 300_000)) {
        throw new Error('Invalid Music length: music_length_ms (expected integer milliseconds between 3000 and 300000).');
      }
    }
  }
  if (speech && (typeof resolvedParameters.voice !== 'string' || !resolvedParameters.voice.trim())) {
    throw new Error(model.provider === 'account' ? 'Choose a voice in parameters.voice' : 'Choose a provider voice ID in parameters.voice');
  }
  if (model.modality === 'video') {
    if (resolvedParameters.aspect_ratio !== undefined) {
      throw new Error('OpenDesign video models use parameters.ratio (not aspect_ratio).');
    }
    if (resolvedParameters.duration_seconds !== undefined) {
      throw new Error('OpenDesign video models use parameters.duration (integer seconds), not duration_seconds.');
    }
    if (resolvedParameters.generate_audio !== undefined && typeof resolvedParameters.generate_audio !== 'boolean') {
      throw new Error(
        model.provider === 'account'
          ? 'Invalid account model parameter: generate_audio must be boolean'
          : 'Invalid model parameter: generate_audio must be boolean',
      );
    }
    if (videoAudioAlwaysOn(model) && resolvedParameters.generate_audio === false) {
      throw new Error(`Model ${model.id} permanently generates native audio and does not support generate_audio=false.`);
    }
    if (resolvedParameters.ratio !== undefined && (typeof resolvedParameters.ratio !== 'string' || !resolvedParameters.ratio.trim())) {
      throw new Error(
        model.provider === 'account'
          ? 'Invalid account model parameter: ratio must be a non-empty string'
          : 'Invalid model parameter: ratio must be a non-empty string',
      );
    }
    if (resolvedParameters.resolution !== undefined && (typeof resolvedParameters.resolution !== 'string' || !resolvedParameters.resolution.trim())) {
      throw new Error(
        model.provider === 'account'
          ? 'Invalid account model parameter: resolution must be a non-empty string'
          : 'Invalid model parameter: resolution must be a non-empty string',
      );
    }
    if (resolvedParameters.duration !== undefined) {
      const autoAllowed = resolvedParameters.duration === -1 && supportsAutoVideoDuration(model);
      if (!autoAllowed && (typeof resolvedParameters.duration !== 'number' || !Number.isInteger(resolvedParameters.duration) || resolvedParameters.duration <= 0)) {
        throw new Error(
          model.provider === 'account'
            ? 'Invalid account model parameter: duration must be a positive integer'
            : 'Invalid model parameter: duration must be a positive integer',
        );
      }
    }
  }
}
