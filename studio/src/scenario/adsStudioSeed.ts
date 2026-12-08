import type { AssetReference } from '../../../shared/asset-library';
import type { ScenarioId } from '../../../shared/scenarios';

export type UploadedSeedReference = {
  reference: AssetReference;
  name: string;
};

export type GameDeliverySlotId =
  | 'cover'
  | 'social'
  | 'store-shots'
  | 'promo-video'
  | 'in-game-offers';

export type AdsStudioSeed = {
  targetScenarioId?: ScenarioId;
  url?: string;
  brand?: string;
  idea?: string;
  salePrice?: string;
  originalPrice?: string;
  promoCode?: string;
  aspect?: string;
  sizePack?: string;
  isGameSeed?: boolean;
  targetDeliverySlot?: GameDeliverySlotId;
  preselectedSpecId?: string;
  batchCount?: number;
  sourceTemplateId?: string;
  sourceTemplateTitle?: string;
  sourceTemplatePoster?: string;
  customProductPreview?: string | null;
  uploadedReference?: UploadedSeedReference | null;
  createdAt: number;
};

export type PersistedVisualSeed = {
  sourceTemplateId?: string;
  sourceTemplateTitle?: string;
  sourceTemplatePoster?: string;
  customProductPreview?: string | null;
  brand?: string;
  isGameSeed?: boolean;
  targetDeliverySlot?: GameDeliverySlotId;
  preselectedSpecId?: string;
};

const SEED_STORAGE_KEY = 'om-ads-studio-seed';
const RUN_VISUAL_PREFIX = 'om-ads-run-visual:';
const SEED_TTL_MS = 10 * 60 * 1000;
const STRICT_MODE_REPLAY_MS = 1500;

let memorySeed: AdsStudioSeed | null = null;
let lastConsumed: { scenarioId: ScenarioId; seed: AdsStudioSeed; consumedAt: number } | null = null;

export function setAdsStudioSeed(seed: Omit<AdsStudioSeed, 'createdAt'>): void {
  const payload: AdsStudioSeed = { ...seed, createdAt: Date.now() };
  memorySeed = payload;
  lastConsumed = null;
  try {
    window.sessionStorage.setItem(SEED_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export function peekAdsStudioSeed(scenarioId: ScenarioId): AdsStudioSeed | null {
  return readAdsStudioSeed(scenarioId, false);
}

export function consumeAdsStudioSeed(scenarioId: ScenarioId): AdsStudioSeed | null {
  return readAdsStudioSeed(scenarioId, true);
}

function readAdsStudioSeed(scenarioId: ScenarioId, consume: boolean): AdsStudioSeed | null {
  let candidate = memorySeed;
  if (!candidate) {
    try {
      const raw = window.sessionStorage.getItem(SEED_STORAGE_KEY);
      if (raw) candidate = JSON.parse(raw) as AdsStudioSeed;
    } catch {
      candidate = null;
    }
  }
  if (!candidate) {
    // React 18 StrictMode runs mount effects twice in dev; replay the just-consumed seed
    if (
      lastConsumed &&
      lastConsumed.scenarioId === scenarioId &&
      Date.now() - lastConsumed.consumedAt < STRICT_MODE_REPLAY_MS
    ) {
      return lastConsumed.seed;
    }
    return null;
  }
  if (Date.now() - candidate.createdAt > SEED_TTL_MS) {
    if (consume) clearAdsStudioSeed();
    return null;
  }
  if (candidate.targetScenarioId && candidate.targetScenarioId !== scenarioId) {
    return null;
  }
  if (!consume) return candidate;
  lastConsumed = { scenarioId, seed: candidate, consumedAt: Date.now() };
  memorySeed = null;
  try {
    window.sessionStorage.removeItem(SEED_STORAGE_KEY);
  } catch {
    // ignore
  }
  return candidate;
}

export function clearAdsStudioSeed(): void {
  memorySeed = null;
  lastConsumed = null;
  try {
    window.sessionStorage.removeItem(SEED_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function saveRunVisualSeed(key: string, seed: PersistedVisualSeed | null): void {
  try {
    if (!seed) {
      window.sessionStorage.removeItem(`${RUN_VISUAL_PREFIX}${key}`);
      return;
    }
    window.sessionStorage.setItem(`${RUN_VISUAL_PREFIX}${key}`, JSON.stringify(seed));
  } catch {
    // ignore storage errors
  }
}

export function readRunVisualSeed(key: string): PersistedVisualSeed | null {
  try {
    const raw = window.sessionStorage.getItem(`${RUN_VISUAL_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as PersistedVisualSeed) : null;
  } catch {
    return null;
  }
}
