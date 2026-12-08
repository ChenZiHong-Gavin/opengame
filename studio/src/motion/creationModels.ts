import { capabilitySupportsModel, findCapability, type CapabilityDefinition } from '../../../shared/capability-registry';
import { isModelRunnableOnProvider, modelReferenceLimit, type Modality, type Model } from '../../../shared/gateway';
import { imageFeatures } from '../../../shared/image-features';
import { videoFeatures } from '../../../shared/video-features';
import { isFeatureScene, sceneFeature, sceneVideoFeature, supportsScene, type StudioDestination, type StudioScene } from './creativeStudios';
import type { loadGateway } from './gatewayClient';
import { generationAccountPrompt, isOpenDesignProvider, isUnifiedCloudGateway, modelFamilyLabel, providerRank, providerReady, studioModelRank, withOpenDesignModels } from './imageMenuModels';

/**
 * Resolves eligible models for Studio scenes and ordinary Assets library generation.
 * Every scene matches models dynamically by modality and declared capabilities (`supportsScene`)
 * without static model-ID allowlists, so newly published OpenDesign models appear automatically.
 * With two or more image references, models that accept fewer drop out (e.g. Seedream 5.5 accepts 1).
 */
export function creationModels(
  gateway: Awaited<ReturnType<typeof loadGateway>> | undefined,
  modality: Modality,
  modelId?: string | null,
  destination?: StudioDestination,
  referenceCount = 0,
  templateModelId?: string,
) {
  const providers = gateway?.status.providers ?? [];
  const scene = destination?.scene;
  const feature = scene && sceneFeature(scene);
  const videoFeature = scene && sceneVideoFeature(scene);
  const activeCap = scene ? findCapability(feature ?? videoFeature ?? scene.id, gateway?.capabilities) : undefined;
  const strictCapabilityFilter = Boolean(activeCap && (activeCap.executor.kind === 'dedicated-model' || (scene && 'capabilityId' in scene)));
  const featureScene = isFeatureScene(scene);
  const mediaStudio = destination?.studio.id === 'design' || destination?.studio.id === 'cinema';
  const accountPrompt = mediaStudio ? generationAccountPrompt(providers) : undefined;
  // Every Studio scene follows the live gateway catalog without static model-ID allowlists; flagship rank orders display only.
  // Keep unconfigured third-party BYOK presets out of Studio pickers unless that provider is ready or explicitly pinned.
  const previewLocalSetup = scene && !(featureScene && isUnifiedCloudGateway(providers));
  const catalogModels = gateway && (previewLocalSetup ? withOpenDesignModels(gateway.models, providers, accountPrompt === 'upgrade') : gateway.models);
  const listed = (catalogModels ?? []).filter(model => model.modality === modality
    && (!scene || isOpenDesignProvider(model.provider) || (model.provider === 'codex' && model.modelId === 'image-generation') || providerReady(providers, model.provider) || model.id === modelId)
    && (!scene || supportsScene(model, scene))
    && (!strictCapabilityFilter || !activeCap || capabilitySupportsModel(activeCap, model))
    && (!featureScene || isOpenDesignProvider(model.provider)))
    .sort((a, b) => providerRank(a.provider) - providerRank(b.provider)
      || (scene ? studioModelRank(a) - studioModelRank(b) || modelFamilyLabel(a).localeCompare(modelFamilyLabel(b)) : 0));
  // When nothing takes every reference, keep the list so the page can explain the limit instead of offering setup.
  const fitting = referenceCount >= 2 && modality === 'image' ? listed.filter(model => modelReferenceLimit(model) >= referenceCount) : listed;
  const compatible = fitting.length ? fitting : listed;
  const available = compatible.filter(model => isModelRunnableOnProvider(model, providers));
  const pinned = modelId ? compatible.find(model => model.id === modelId) : undefined;
  const capRecommended = activeCap && (activeCap.executor.kind === 'prompt-preset' || activeCap.executor.kind === 'dedicated-model')
    ? activeCap.executor.recommendedModel
    : undefined;
  const recommendedId = capRecommended ?? (feature ? imageFeatures[feature].recommended : videoFeature ? videoFeatures[videoFeature].recommended : undefined);
  const recommended = (models: typeof listed) => recommendedId ? models.find(model => model.modelId === recommendedId) : undefined;
  const accountPreviews = accountPrompt ? compatible.filter(model => model.provider === 'account') : [];
  const preferred = pinned ?? (modelId && !featureScene ? undefined
    : available.find(model => model.modelId === templateModelId) ?? recommended(available)
      ?? available.find(model => model.id === gateway?.status.routes[modality]) ?? available[0]
      ?? accountPreviews.find(model => model.modelId === templateModelId) ?? recommended(accountPreviews) ?? accountPreviews[0]
      ?? (scene ? recommended(compatible) ?? compatible[0] : undefined));
  const selected = available.find(model => model.id === preferred?.id);
  const choices = scene ? compatible : available;
  return { available, selected, choices, compatible, preferred, accountPrompt };
}

/**
 * Maximum number of reference images the user can attach in a Studio scene.
 * Feature scenes (e.g. Image blend, 2 to 5 references) cap attachments to the best available
 * (or compatible) model's limit clamped by the feature/capability rule — even before provider setup.
 */
export function attachableReferenceLimit(
  resolved: ReturnType<typeof creationModels>,
  scene?: StudioScene,
  capabilities?: readonly CapabilityDefinition[],
): number {
  const feature = scene && sceneFeature(scene);
  const videoFeature = scene && sceneVideoFeature(scene);
  const activeCap = scene ? findCapability(feature ?? videoFeature ?? scene.id, capabilities) : undefined;
  const featureMax = feature ? imageFeatures[feature].maxReferences : undefined;
  const capMax = activeCap?.input.maxReferences;
  const ceiling = Math.min(
    featureMax ?? Infinity,
    capMax ?? Infinity,
    scene?.modality === 'video' ? 1 : Infinity,
  );
  if (isFeatureScene(scene)) {
    const pool = resolved.available.length ? resolved.available : resolved.compatible;
    if (!pool.length) return Number.isFinite(ceiling) ? ceiling : 1;
    const best = pool.reduce((max, model) => Math.max(max, modelReferenceLimit(model)), 0);
    return Math.min(best, ceiling);
  }
  const activeModel = resolved.selected ?? resolved.preferred;
  const limit = activeModel ? modelReferenceLimit(activeModel) : 1;
  return Math.min(limit, ceiling);
}
