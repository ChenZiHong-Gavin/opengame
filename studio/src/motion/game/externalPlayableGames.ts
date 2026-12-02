// Dynamic runtime client for verified single-game external H5 embeds (OnlineGames.io & Playgama).
//
// Separation boundary:
// 1. External playable games are fetched dynamically from `GET /motion-api/games/external-feed`
//    (backed by Prism/OSS or `shared/external-playable-games.json`) and are NEVER bundled into
//    the frontend JS bundle or mixed into `templates.game` / Explore's template masonry grid.
// 2. Every external embed entry is strictly play-only (`allowRemix: false`) and validated by
//    `parseExternalPlayableCatalog`, rejecting blacklisted sources (GameMonetize, GamePix,
//    CrazyGames, Poki) even if a remote feed attempts to include them.
import { useEffect, useSyncExternalStore } from 'react';
import { preconnect } from 'react-dom';
import {
  emptyExternalPlayableCatalog,
  isAllowedExternalCoverUrl,
  parseExternalPlayableCatalog,
  toExternalPlayableGameCard,
  type ExternalPlayableCatalog,
  type ExternalPlayableEntry,
  type ExternalPlayableProbe,
} from '../../../../shared/external-playable-feed';
import type { GameCard } from '../../../../shared/game-contract';
import { genreCovers } from './gameCatalog';

export {
  emptyExternalPlayableCatalog,
  parseExternalPlayableCatalog,
  type ExternalPlayableCatalog,
  type ExternalPlayableEntry,
  type ExternalPlayableProbe,
};

export const EXTERNAL_PLAYABLE_FEED_ENDPOINT = '/motion-api/games/external-feed';

let activeCatalog: ExternalPlayableCatalog = emptyExternalPlayableCatalog();
let activeGames: GameCard[] = [];
let activeMetaById = new Map<string, ExternalPlayableEntry>();
let activeGameById = new Map<string, GameCard>();
let hasLoadedDefaultEndpoint = false;
let inflightDefaultFetch: Promise<ExternalPlayableCatalog> | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) listener();
}

function applyCatalog(catalog: ExternalPlayableCatalog) {
  activeCatalog = catalog;
  const nextMeta = new Map<string, ExternalPlayableEntry>();
  const nextGameById = new Map<string, GameCard>();
  const nextGames: GameCard[] = [];
  for (const item of catalog.games) {
    const card = toExternalPlayableGameCard(item, catalog.generatedAt, genreCovers[item.genre] ?? null);
    if (isAllowedExternalCoverUrl(item.coverUrl, item.provider)) {
      card.cover = `/motion-api/games/external-cover/${encodeURIComponent(item.id)}`;
    }
    nextMeta.set(item.id, item);
    nextGameById.set(item.id, card);
    nextGames.push(card);
  }
  activeMetaById = nextMeta;
  activeGameById = nextGameById;
  activeGames = nextGames;
  notifyListeners();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getExternalPlayableCatalogSnapshot(): ExternalPlayableCatalog {
  return activeCatalog;
}

export function getExternalPlayableGamesSnapshot(): GameCard[] {
  return activeGames;
}

export function getExternalPlayableGameById(gameId: string): GameCard | undefined {
  return activeGameById.get(gameId);
}

export function getExternalPlayableMetaById(gameId: string): ExternalPlayableEntry | undefined {
  return activeMetaById.get(gameId);
}

/**
 * External H5 embed feeds are strictly play-only and must never expose a "Remix" action that
 * implies copying third-party art or code. Fails closed on the `ext-` prefix even before the
 * dynamic feed resolves.
 */
export function isExternalEmbedRemixBlocked(gameId: string): boolean {
  const meta = activeMetaById.get(gameId);
  if (meta) return !meta.allowRemix;
  return gameId.startsWith('ext-');
}

export async function fetchExternalPlayableCatalog(
  endpointUrl = EXTERNAL_PLAYABLE_FEED_ENDPOINT,
  fetcher: typeof fetch = fetch,
): Promise<ExternalPlayableCatalog> {
  const isDefault = endpointUrl === EXTERNAL_PLAYABLE_FEED_ENDPOINT && fetcher === fetch;
  if (isDefault && hasLoadedDefaultEndpoint) return activeCatalog;
  if (isDefault && inflightDefaultFetch) return inflightDefaultFetch;

  const task = (async () => {
    try {
      const response = await fetcher(endpointUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok) return activeCatalog;
      const parsed = parseExternalPlayableCatalog(await response.json());
      if (!parsed) return activeCatalog;
      if (isDefault) hasLoadedDefaultEndpoint = true;
      applyCatalog(parsed);
      return parsed;
    } catch {
      return activeCatalog;
    } finally {
      if (isDefault) inflightDefaultFetch = null;
    }
  })();

  if (isDefault) inflightDefaultFetch = task;
  return task;
}

/** Subscribe to the dynamically loaded external playable H5 feed when Game mode is active. */
export function useExternalPlayableGames(enabled = true): GameCard[] {
  const games = useSyncExternalStore(subscribe, getExternalPlayableGamesSnapshot, getExternalPlayableGamesSnapshot);
  useEffect(() => {
    if (!enabled) return;
    void fetchExternalPlayableCatalog();
  }, [enabled]);
  return games;
}

/**
 * Warm DNS + TLS connections to external H5 game hosts (and known companion asset CDNs) before navigation.
 */
export function warmExternalGameOrigins(embedUrl: string | null | undefined): void {
  if (!embedUrl) return;
  try {
    const parsed = new URL(embedUrl);
    if (parsed.protocol !== 'https:') return;
    preconnect(parsed.origin);
    if (parsed.hostname === 'playgama.com' || parsed.hostname.endsWith('.playgama.com')) {
      preconnect('https://static.playgama.com');
      preconnect('https://api.playgama.com');
    }
  } catch {
    /* ignore malformed external urls */
  }
}

/** Deterministic test helper to populate or reset the in-memory external H5 feed store without network calls. */
export function seedExternalPlayableCatalogForTest(catalog: ExternalPlayableCatalog | null): void {
  hasLoadedDefaultEndpoint = Boolean(catalog);
  inflightDefaultFetch = null;
  applyCatalog(catalog ?? emptyExternalPlayableCatalog());
}
