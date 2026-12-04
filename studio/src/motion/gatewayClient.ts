import type { CapabilityDefinition } from '../../../shared/capability-registry';
import type { GatewayStatus, Model, GenerationJob, GenerateInput } from '../../../shared/gateway';
import { isClientCacheEnabled } from '../utils/clientCacheMode';
import {
  clearGatewayCacheState,
  getFreshCachedGateway,
  getGatewayCacheGeneration,
  peekCachedGateway,
  saveCachedGateway,
  type LoadedGateway,
} from './gatewayCache';
export type { GatewayStatus, Model, GenerationJob, GenerateInput, Modality, GeneratedAsset } from '../../../shared/gateway';
export { peekCachedGateway, type LoadedGateway } from './gatewayCache';

let inflightModels: Promise<Model[]> | null = null;
let inflightGateway: Promise<LoadedGateway> | null = null;
let gatewayListenerRegistered = false;
let lastCatalogVersion: string | undefined;
let lastModelsRefreshing = false;

export function invalidateGatewayCache(): void {
  clearGatewayCacheState();
  inflightModels = null;
  inflightGateway = null;
}

/** Warms the gateway catalog cache in the background when missing or expired. */
export function prefetchGateway(): void {
  if (!isClientCacheEnabled()) return;
  if (getFreshCachedGateway()) return;
  void loadGateway().catch(() => {});
}

function ensureGatewayInvalidationListener(): void {
  if (gatewayListenerRegistered || typeof window === 'undefined') return;
  gatewayListenerRegistered = true;
  window.addEventListener('motion:gateway-changed', invalidateGatewayCache);
}

function currentTrackingContext(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const value = new URLSearchParams(window.location.search).get('tracking_context');
  return value && /^[0-9a-f-]{36}$/i.test(value) ? value : undefined;
}

export async function gatewayRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (method !== 'GET') invalidateGatewayCache();
  const trackingContext = currentTrackingContext();
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (trackingContext) headers['X-Tracking-Context'] = trackingContext;
  const response = await fetch('/motion-api/' + path, {
    method,
    headers: Object.keys(headers).length ? headers : undefined,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const catalogVersion = response.headers?.get?.('X-Gateway-Catalog-Version') ?? undefined;
  if (catalogVersion) {
    const changed = lastCatalogVersion !== undefined && catalogVersion !== lastCatalogVersion;
    lastCatalogVersion = catalogVersion;
    if (changed) {
      invalidateGatewayCache();
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('motion:gateway-changed'));
    }
  }
  const data = await response.json();
  if (!response.ok) {
    // Keep the HTTP status and the service's error code so callers can tell a billing or concurrency refusal
    // from a generic failure without matching English message text.
    const code = typeof data?.code === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(data.code) ? data.code : undefined;
    throw Object.assign(
      new Error(data?.error || 'Model gateway request failed'),
      { status: response.status },
      code ? { code } : {},
      data?.applied === false ? { applied: false } : {},
    );
  }
  return data as T;
}

export async function loadModels(): Promise<Model[]> {
  ensureGatewayInvalidationListener();
  if (inflightModels) return inflightModels;
  const run = (async () => {
    const models: Model[] = []; let offset: number | null = 0; let refreshing = false;
    do {
      const page: { models: Model[]; nextOffset: number | null; catalogRefreshing?: boolean } = await gatewayRequest(`models?offset=${offset}&limit=100`);
      if (page.catalogRefreshing) refreshing = true;
      models.push(...page.models); offset = page.nextOffset;
    } while (offset !== null && models.length < 5000);
    lastModelsRefreshing = refreshing;
    return models;
  })();
  inflightModels = run;
  return run.finally(() => {
    if (inflightModels === run) inflightModels = null;
  });
}
export async function loadGateway(): Promise<LoadedGateway> {
  ensureGatewayInvalidationListener();
  const cached = getFreshCachedGateway();
  if (cached) return cached;
  if (inflightGateway) return inflightGateway;
  const generation = getGatewayCacheGeneration();
  const run = Promise.all([
    gatewayRequest<GatewayStatus>('models/capabilities'),
    loadModels(),
    gatewayRequest<{ capabilities: CapabilityDefinition[] }>('capabilities?action=catalog')
      .then(res => (Array.isArray(res?.capabilities) ? res.capabilities : undefined))
      .catch(() => undefined),
  ]).then(
    ([status, models, capabilities]) => {
      const catalogRefreshing = lastModelsRefreshing;
      const result: LoadedGateway = {
        status,
        models,
        ...(capabilities ? { capabilities } : {}),
        ...(catalogRefreshing ? { catalogRefreshing: true } : {}),
      };
      if (!catalogRefreshing) saveCachedGateway(result, generation);
      return result;
    },
  );
  inflightGateway = run;
  return run.finally(() => {
    if (inflightGateway === run) inflightGateway = null;
  });
}

/** Shared entry point for future property panels and other editor consumers. */
export function generateAsset(input: GenerateInput) {
  return gatewayRequest<{ job: GenerationJob }>('generations', 'POST', input);
}
