import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CURATED_TOP_EARNING_ORDER,
  isListedGameTemplate,
  type GameCard,
  type GameGenre,
} from '../../../../shared/game-contract';
import {
  fetchExternalPlayableCatalog,
  getExternalPlayableGamesSnapshot,
  isExternalEmbedRemixBlocked,
} from './externalPlayableGames';
import {
  bundledGames,
  communityGames,
  coverUrl,
  formatPlays,
  gameApi,
  isTopEarningGame,
  prefetchGameFrameUrl,
} from './gameCatalog';
import {
  readAllStoredGameReactions,
  type GameReactionKind,
} from './gameReactions';

const FEED_BATCH_SIZE = 24;
const PREFETCH_THRESHOLD = 6;
const FEED_SEED_SESSION_KEY = 'om.game-feed.seed.v1';

const CURATED_RANK_MAP = new Map<string, number>(
  CURATED_TOP_EARNING_ORDER.map((id, index) => [id, index]),
);

export type FeedTransitionDirection = 'up' | 'down' | null;

export interface GameFeedIndexedItem {
  game: GameCard;
  id: string;
  genre: GameGenre;
  style: string;
  orientation: 'portrait' | 'landscape';
  creator: string;
  isTopEarning: boolean;
  curatedRank: number | null;
  featured: boolean;
  qualityScore: number;
}

export interface GameFeedPoolIndex {
  items: GameFeedIndexedItem[];
  byId: Map<string, GameFeedIndexedItem>;
  byGenre: Map<GameGenre, string[]>;
  totalCount: number;
}

function rotl32(value: number, shift: number): number {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

function mix32(value: number): number {
  let z = (value + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/**
 * 128-bit xoshiro128** PRNG seeded from an arbitrary string via four
 * FNV-1a/SplitMix32 lanes so every visitor/session receives an unbiased
 * decorrelated permutation while `(seed, round)` stays repeatable.
 */
export function seedXoshiro128ss(seed: string): () => number {
  const lanes: [number, number, number, number] = [
    0x243f6a88, 0x85a308d3, 0x13198a2e, 0x03707344,
  ];
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    const laneIdx = (i & 3) as 0 | 1 | 2 | 3;
    lanes[laneIdx] = Math.imul(lanes[laneIdx] ^ ch, 16777619) >>> 0;
    lanes[((i + 1) & 3) as 0 | 1 | 2 | 3] =
      (lanes[((i + 1) & 3) as 0 | 1 | 2 | 3] + rotl32(ch + i + 1, 7)) >>> 0;
  }
  let s0 = mix32(lanes[0] ^ lanes[2]);
  let s1 = mix32(lanes[1] ^ lanes[3]);
  let s2 = mix32(lanes[2] ^ rotl32(lanes[0], 11));
  let s3 = mix32(lanes[3] ^ rotl32(lanes[1], 19));
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x9e3779b9;
    s2 = 0x6d2b79f5;
  }
  const nextUint32 = () => {
    const result = Math.imul(rotl32(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl32(s3, 11);
    return result;
  };
  for (let i = 0; i < 4; i++) nextUint32();
  return () => nextUint32() / 4294967296;
}

export function createVisitorFeedSeed(): string {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const existing = sessionStorage.getItem(FEED_SEED_SESSION_KEY)?.trim();
      if (existing) return existing;
    }
  } catch {
    /* sessionStorage may be unavailable. */
  }
  let generated = '';
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      generated = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    /* Fall back to Math.random below. */
  }
  if (!generated) {
    generated = `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(FEED_SEED_SESSION_KEY, generated);
    }
  } catch {
    /* Ignore quota/sandbox failures. */
  }
  return generated;
}

export function buildRoundFeedSeed(
  visitorSeed: string,
  round: number,
  salt?: string,
): string {
  return salt ? `${visitorSeed}:${salt}:${round}` : `${visitorSeed}:${round}`;
}

export function isGameFeedEligible(game: GameCard): boolean {
  if (game.source === 'template' && !isListedGameTemplate(game.id)) return false;
  if (game.external && !game.external.embeddable) return false;
  if (game.source === 'mine' && game.status !== 'ready' && game.status !== 'published') {
    return false;
  }
  return Boolean(game.id && game.playUrl);
}

/** Merge live service catalog with bundled templates, community games, and verified external H5 embeds. */
export function mergeCatalogIntoPool(
  liveGames: readonly GameCard[] | null | undefined,
  fallbackBundled: readonly GameCard[] = bundledGames,
  community: readonly GameCard[] = [...communityGames, ...getExternalPlayableGamesSnapshot()],
): GameCard[] {
  const byId = new Map<string, GameCard>();
  for (const item of liveGames ?? []) {
    if (isGameFeedEligible(item)) byId.set(item.id, item);
  }
  for (const item of fallbackBundled) {
    if (!byId.has(item.id) && isGameFeedEligible(item)) {
      byId.set(item.id, item);
    }
  }
  for (const item of community) {
    if (!byId.has(item.id) && isGameFeedEligible(item)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
}

export function computeGameQualityScore(game: GameCard): {
  curatedRank: number | null;
  isTopEarning: boolean;
  featured: boolean;
  qualityScore: number;
} {
  const curatedRank = CURATED_RANK_MAP.get(game.id) ?? null;
  const topEarning = isTopEarningGame(game);
  const verifiedExternalEmbed = isExternalEmbedRemixBlocked(game.id) && Boolean(game.external?.embeddable);
  let score = 46;
  if (curatedRank !== null) {
    if (curatedRank < 30) score += 34;
    else if (curatedRank < 65) score += 26;
    else score += 18;
  } else if (topEarning) {
    score += 20;
  } else if (verifiedExternalEmbed) {
    // Give verified external H5 embeds balanced visibility alongside OpenGame's top templates.
    score += 26;
  }
  if (game.plays > 0) {
    score += Math.min(12, Math.log10(game.plays + 1) * 4);
  }
  const netLikes = (game.likes || 0) - (game.dislikes || 0);
  if (netLikes > 0) {
    score += Math.min(8, netLikes * 1.5);
  } else if (netLikes < 0) {
    score -= Math.min(18, Math.abs(netLikes) * 3);
  }
  if (!game.external) {
    // Local templates boot immediately via /motion-api with zero external host failures.
    score += 4;
  }
  const clamped = Math.max(10, Math.min(100, Math.round(score)));
  const featured = Boolean((curatedRank !== null && curatedRank < 45) || topEarning || verifiedExternalEmbed);
  return { curatedRank, isTopEarning: topEarning, featured, qualityScore: clamped };
}

export function indexGameFeedPool(games: readonly GameCard[]): GameFeedPoolIndex {
  const items: GameFeedIndexedItem[] = [];
  const byId = new Map<string, GameFeedIndexedItem>();
  const byGenre = new Map<GameGenre, string[]>();

  for (const game of games) {
    if (!isGameFeedEligible(game) || byId.has(game.id)) continue;
    const { curatedRank, isTopEarning, featured, qualityScore } = computeGameQualityScore(game);
    const orientation: 'portrait' | 'landscape' =
      game.orientation === 'portrait' ? 'portrait' : 'landscape';
    const creator = (
      game.external?.author ||
      (game.source === 'mine' ? 'mine' : 'openmotion')
    ).toLowerCase();

    const entry: GameFeedIndexedItem = {
      game,
      id: game.id,
      genre: game.genre,
      style: game.style ?? 'none',
      orientation,
      creator,
      isTopEarning,
      curatedRank,
      featured,
      qualityScore,
    };
    items.push(entry);
    byId.set(entry.id, entry);
    const genreList = byGenre.get(entry.genre);
    if (genreList) genreList.push(entry.id);
    else byGenre.set(entry.genre, [entry.id]);
  }

  return {
    items,
    byId,
    byGenre,
    totalCount: items.length,
  };
}

export interface SelectRandomGameFeedOptions {
  limit?: number;
  seed?: string;
  excludeIds?: ReadonlySet<string> | readonly string[];
  currentId?: string | null;
  reactions?: Record<string, GameReactionKind>;
}

export interface SelectRandomGameFeedResult {
  items: GameCard[];
  totalAvailable: number;
  cycled: boolean;
}

/**
 * Weighted pseudo-random community feed selector:
 * - Uses 128-bit xoshiro128** + Efraimidis-Spirakis `u^(1/w)` without replacement.
 * - Combines curated/top-earning tier, qualityScore, and subtle local like/dislike affinity.
 * - Runs an 8-candidate lookahead anti-clump pass preventing back-to-back duplicate genres,
 *   A-B-A-B genre ping-pong, 3-in-a-row same orientation, or consecutive same creator/style.
 */
export function selectRandomGameFeed(
  pool: GameFeedPoolIndex,
  options: SelectRandomGameFeedOptions = {},
): SelectRandomGameFeedResult {
  const limit = options.limit ?? FEED_BATCH_SIZE;
  const totalAvailable = pool.items.length;
  if (totalAvailable === 0 || limit <= 0) {
    return { items: [], totalAvailable, cycled: false };
  }

  const excluded =
    options.excludeIds instanceof Set
      ? options.excludeIds
      : new Set(options.excludeIds ?? []);
  const currentId = options.currentId ?? null;

  const unseen = pool.items.filter(entry => !excluded.has(entry.id));
  const cycled = unseen.length === 0;
  let workingPool = cycled
    ? pool.items.filter(entry => entry.id !== currentId)
    : unseen;
  if (workingPool.length === 0) {
    workingPool = pool.items;
  }

  const reactions = options.reactions ?? {};
  const genreLikeBoost = new Map<GameGenre, number>();
  const dislikedIds = new Set<string>();
  for (const [id, reaction] of Object.entries(reactions)) {
    if (reaction === 'dislike') {
      dislikedIds.add(id);
    } else if (reaction === 'like') {
      const entry = pool.byId.get(id);
      if (entry) {
        genreLikeBoost.set(entry.genre, (genreLikeBoost.get(entry.genre) ?? 0) + 1);
      }
    }
  }

  const resolvedSeed = options.seed?.trim() || createVisitorFeedSeed();
  const rng = seedXoshiro128ss(resolvedSeed);

  const weighted = workingPool
    .map(item => {
      const tierWeight = item.featured ? 2.6 : 1.15;
      const qualityMultiplier = 1 + item.qualityScore / 100;
      const likeHits = Math.min(3, genreLikeBoost.get(item.genre) ?? 0);
      const affinityMultiplier = 1 + likeHits * 0.14;
      const dislikePenalty = dislikedIds.has(item.id) ? 0.15 : 1;
      const weight = Math.max(
        0.05,
        tierWeight * qualityMultiplier * affinityMultiplier * dislikePenalty,
      );
      const u = Math.max(rng(), 1e-12);
      const key = u ** (1 / weight);
      return { item, key };
    })
    .sort((a, b) => b.key - a.key);

  const remaining = weighted.map(w => w.item);
  const picked: GameFeedIndexedItem[] = [];
  const multipleGenres = pool.byGenre.size > 1;

  let lastGenre: GameGenre | null = null;
  let secondLastGenre: GameGenre | null = null;
  let lastOrientation: 'portrait' | 'landscape' | null = null;
  let secondLastOrientation: 'portrait' | 'landscape' | null = null;
  let lastCreator: string | null = null;
  let lastStyle: string | null = null;

  if (currentId) {
    const cur = pool.byId.get(currentId);
    if (cur) {
      lastGenre = cur.genre;
      lastOrientation = cur.orientation;
      lastCreator = cur.creator;
      lastStyle = cur.style;
    }
  }

  while (remaining.length > 0 && picked.length < limit) {
    const windowSize = Math.min(remaining.length, 8);
    let bestIdx = 0;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let idx = 0; idx < windowSize; idx++) {
      const candidate = remaining[idx];
      if (!candidate) continue;
      let penalty = idx * 0.6 + rng() * 0.25;

      if (multipleGenres && candidate.genre === lastGenre) {
        penalty += 100;
      } else if (multipleGenres && candidate.genre === secondLastGenre) {
        penalty += 12;
      }
      if (
        candidate.orientation === lastOrientation &&
        candidate.orientation === secondLastOrientation
      ) {
        penalty += 6;
      }
      if (
        candidate.creator !== 'openmotion' &&
        candidate.creator === lastCreator
      ) {
        penalty += 4;
      }
      if (candidate.style !== 'none' && candidate.style === lastStyle) {
        penalty += 3;
      }
      if (dislikedIds.has(candidate.id)) {
        penalty += 25;
      }

      if (penalty < bestScore) {
        bestScore = penalty;
        bestIdx = idx;
      }
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    if (!chosen) break;
    picked.push(chosen);

    secondLastGenre = lastGenre;
    lastGenre = chosen.genre;
    secondLastOrientation = lastOrientation;
    lastOrientation = chosen.orientation;
    lastCreator = chosen.creator;
    lastStyle = chosen.style;
  }

  return {
    items: picked.map(entry => entry.game),
    totalAvailable,
    cycled,
  };
}

/**
 * Deterministic seeded community baseline like count so every title displays active,
 * tiered engagement that ticks up organically when the player clicks Like.
 */
export function computeSeededLikeBaseline(
  game: Pick<GameCard, 'id' | 'tags' | 'plays' | 'likes' | 'source'>,
): number {
  const rng = seedXoshiro128ss(`like-baseline:v1:${game.id}`);
  const skew = rng() ** 1.35;
  const jitter = Math.floor(rng() * 19) - 9;
  const curatedRank = CURATED_RANK_MAP.get(game.id) ?? null;

  let min = 186;
  let max = 940;
  if (curatedRank !== null && curatedRank < 30) {
    min = 1850;
    max = 9640;
  } else if (curatedRank !== null || isTopEarningGame(game)) {
    min = 680;
    max = 3480;
  } else if (game.source === 'community') {
    min = 1150;
    max = 7820;
  } else if (game.source === 'mine') {
    min = 68;
    max = 340;
  }

  const raw = Math.round(min + skew * (max - min)) + jitter;
  const playBump = (game.plays || 0) >= 50 ? Math.min(600, Math.round((game.plays || 0) * 0.08)) : 0;
  return Math.max(min, raw) + playBump;
}

/** Format feed like counts with exact grouping below 10K so every +1 click ticks visibly. */
export function formatFeedLikeCount(count: number, locale: string): string {
  const safe = Math.max(0, Math.round(count));
  if (safe < 10_000) {
    return new Intl.NumberFormat(locale || 'en').format(safe);
  }
  return formatPlays(safe, locale);
}

export interface GameFeedController {
  poolIndex: GameFeedPoolIndex;
  currentGame: GameCard | null;
  nextGame: GameCard | null;
  nextGames: GameCard[];
  previousGame: GameCard | null;
  canGoPrevious: boolean;
  totalPoolCount: number;
  transitionDirection: FeedTransitionDirection;
  cycledNotice: boolean;
  syncExternalGame: (game: GameCard) => void;
  pickSurpriseGame: (avoidGameId?: string | null) => GameCard | null;
  goNext: () => GameCard | null;
  goPrevious: () => GameCard | null;
  updateGameRecord: (updated: GameCard) => void;
}

export function useGameFeedController({
  enabled,
  currentGameId,
}: {
  enabled: boolean;
  currentGameId: string | null;
}): GameFeedController {
  const [poolGames, setPoolGames] = useState<GameCard[]>(() =>
    mergeCatalogIntoPool(null, bundledGames, [...communityGames, ...getExternalPlayableGamesSnapshot()]),
  );
  const poolIndex = useMemo(() => indexGameFeedPool(poolGames), [poolGames]);
  const poolIndexRef = useRef(poolIndex);
  poolIndexRef.current = poolIndex;

  const visitorSeedRef = useRef<string | null>(null);
  if (!visitorSeedRef.current) {
    visitorSeedRef.current = createVisitorFeedSeed();
  }

  const roundRef = useRef(1);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const forwardQueueRef = useRef<GameCard[]>([]);
  const historyRef = useRef<GameCard[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const cycledTimerRef = useRef<number | null>(null);

  const [transitionDirection, setTransitionDirection] = useState<FeedTransitionDirection>(null);
  const [cycledNotice, setCycledNotice] = useState(false);
  const [adjacentGames, setAdjacentGames] = useState<{
    prev: GameCard | null;
    next: GameCard | null;
    nextGames: GameCard[];
  }>({
    prev: null,
    next: null,
    nextGames: [],
  });

  const syncAdjacentGames = useCallback(() => {
    const index = poolIndexRef.current;
    const resolveFresh = (candidate: GameCard | null | undefined): GameCard | null =>
      candidate ? (index.byId.get(candidate.id)?.game ?? candidate) : null;

    const activeId =
      historyIndexRef.current >= 0
        ? historyRef.current[historyIndexRef.current]?.id
        : undefined;
    const rawPrev =
      historyIndexRef.current > 0
        ? historyRef.current[historyIndexRef.current - 1]
        : null;

    const upcomingRaw: GameCard[] = [];
    const seenNext = new Set<string>(activeId ? [activeId] : []);
    if (historyIndexRef.current >= 0 && historyIndexRef.current < historyRef.current.length - 1) {
      for (const candidate of historyRef.current.slice(historyIndexRef.current + 1)) {
        if (!candidate || seenNext.has(candidate.id)) continue;
        seenNext.add(candidate.id);
        upcomingRaw.push(candidate);
        if (upcomingRaw.length >= 2) break;
      }
    }
    if (upcomingRaw.length < 2) {
      for (const candidate of forwardQueueRef.current) {
        if (!candidate || seenNext.has(candidate.id)) continue;
        seenNext.add(candidate.id);
        upcomingRaw.push(candidate);
        if (upcomingRaw.length >= 2) break;
      }
    }

    const prev = resolveFresh(rawPrev);
    const nextGames = upcomingRaw
      .map(resolveFresh)
      .filter((item): item is GameCard => item !== null);
    const next = nextGames[0] ?? null;

    setAdjacentGames(cur => {
      const curNextKey = cur.nextGames.map(item => item.id).join('\0');
      const nextKey = nextGames.map(item => item.id).join('\0');
      if (cur.prev?.id === prev?.id && cur.next?.id === next?.id && curNextKey === nextKey) {
        return cur;
      }
      return { prev, next, nextGames };
    });
  }, []);

  const flashCycledNotice = useCallback(() => {
    setCycledNotice(true);
    if (cycledTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(cycledTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      cycledTimerRef.current = window.setTimeout(() => {
        setCycledNotice(false);
        cycledTimerRef.current = null;
      }, 3200);
    }
  }, []);

  useEffect(() => () => {
    if (cycledTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(cycledTimerRef.current);
    }
  }, []);

  // Hydrate full local + custom workspace library and external playable H5 feed once active.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void Promise.allSettled([gameApi.catalog(), fetchExternalPlayableCatalog()])
      .then(([catalogResult]) => {
        if (cancelled) return;
        const liveGames =
          catalogResult.status === 'fulfilled' && Array.isArray(catalogResult.value?.games)
            ? catalogResult.value.games
            : null;
        const externalGames = getExternalPlayableGamesSnapshot();
        const merged = mergeCatalogIntoPool(liveGames, bundledGames, [...communityGames, ...externalGames]);
        setPoolGames(merged);
        const byId = new Map(merged.map(g => [g.id, g]));
        historyRef.current = historyRef.current.map(item => byId.get(item.id) ?? item);
        forwardQueueRef.current = forwardQueueRef.current.map(item => byId.get(item.id) ?? item);
        syncAdjacentGames();
      })
      .catch(() => {
        /* Keep bundled + community index working smoothly offline. */
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, syncAdjacentGames]);

  const refillForwardQueue = useCallback(
    (anchorId?: string | null) => {
      const index = poolIndexRef.current;
      if (index.totalCount === 0) return false;
      const queuedIds = new Set(forwardQueueRef.current.map(g => g.id));
      const exclude = new Set<string>([...seenIdsRef.current, ...queuedIds]);
      if (anchorId) exclude.add(anchorId);

      const batch = selectRandomGameFeed(index, {
        limit: FEED_BATCH_SIZE,
        seed: buildRoundFeedSeed(visitorSeedRef.current!, roundRef.current),
        excludeIds: exclude,
        currentId: anchorId ?? historyRef.current[historyIndexRef.current]?.id ?? null,
        reactions: readAllStoredGameReactions(),
      });

      if (batch.cycled) {
        roundRef.current += 1;
        seenIdsRef.current.clear();
        const activeId = anchorId ?? historyRef.current[historyIndexRef.current]?.id;
        if (activeId) seenIdsRef.current.add(activeId);
        const freshBatch = selectRandomGameFeed(index, {
          limit: FEED_BATCH_SIZE,
          seed: buildRoundFeedSeed(visitorSeedRef.current!, roundRef.current),
          excludeIds: seenIdsRef.current,
          currentId: activeId ?? null,
          reactions: readAllStoredGameReactions(),
        });
        forwardQueueRef.current.push(...freshBatch.items.filter(g => !queuedIds.has(g.id)));
        return true;
      }

      forwardQueueRef.current.push(...batch.items.filter(g => !queuedIds.has(g.id)));
      return false;
    },
    [],
  );

  const currentGame = useMemo(() => {
    if (currentGameId) {
      return (
        poolIndex.byId.get(currentGameId)?.game ??
        historyRef.current.find(g => g.id === currentGameId) ??
        null
      );
    }
    const idx = historyIndexRef.current;
    if (idx >= 0 && historyRef.current[idx]) {
      const candidate = historyRef.current[idx];
      return poolIndex.byId.get(candidate.id)?.game ?? candidate;
    }
    return null;
  }, [currentGameId, poolIndex]);

  const syncExternalGame = useCallback(
    (game: GameCard) => {
      seenIdsRef.current.add(game.id);
      setTransitionDirection(null);

      const existingIdx = historyRef.current.findIndex(item => item.id === game.id);
      if (existingIdx >= 0) {
        historyRef.current[existingIdx] = poolIndexRef.current.byId.get(game.id)?.game ?? game;
        historyIndexRef.current = existingIdx;
      } else {
        const sliced = historyRef.current.slice(0, historyIndexRef.current + 1);
        sliced.push(poolIndexRef.current.byId.get(game.id)?.game ?? game);
        historyRef.current = sliced;
        historyIndexRef.current = sliced.length - 1;
      }

      forwardQueueRef.current = forwardQueueRef.current.filter(g => g.id !== game.id);

      if (forwardQueueRef.current.length < PREFETCH_THRESHOLD) {
        refillForwardQueue(game.id);
      }
      syncAdjacentGames();
    },
    [refillForwardQueue, syncAdjacentGames],
  );

  const pickSurpriseGame = useCallback(
    (avoidGameId?: string | null): GameCard | null => {
      const index = poolIndexRef.current;
      if (index.totalCount === 0) return null;
      const avoidId = avoidGameId ?? currentGameId ?? null;
      if (avoidId) seenIdsRef.current.add(avoidId);

      if (forwardQueueRef.current.length < PREFETCH_THRESHOLD) {
        const didCycle = refillForwardQueue(avoidId);
        if (didCycle) flashCycledNotice();
      }

      let nextIdx = forwardQueueRef.current.findIndex(g => g.id !== avoidId);
      if (nextIdx === -1) {
        const didCycle = refillForwardQueue(avoidId);
        if (didCycle) flashCycledNotice();
        nextIdx = forwardQueueRef.current.findIndex(g => g.id !== avoidId);
      }

      let picked: GameCard | null = null;
      if (nextIdx >= 0) {
        picked = forwardQueueRef.current.splice(nextIdx, 1)[0] ?? null;
      }
      if (!picked) {
        const fallback = index.items.find(item => item.id !== avoidId) ?? index.items[0];
        picked = fallback?.game ?? null;
      }
      if (!picked) return null;

      picked = index.byId.get(picked.id)?.game ?? picked;
      seenIdsRef.current.add(picked.id);
      const nextHistory = historyRef.current.slice(0, historyIndexRef.current + 1);
      nextHistory.push(picked);
      historyRef.current = nextHistory;
      historyIndexRef.current = nextHistory.length - 1;
      setTransitionDirection('down');

      if (forwardQueueRef.current.length < PREFETCH_THRESHOLD) {
        refillForwardQueue(picked.id);
      }
      syncAdjacentGames();
      return picked;
    },
    [currentGameId, flashCycledNotice, refillForwardQueue, syncAdjacentGames],
  );

  const goNext = useCallback((): GameCard | null => {
    const index = poolIndexRef.current;
    if (index.totalCount === 0) return null;

    if (historyIndexRef.current >= 0 && historyIndexRef.current < historyRef.current.length - 1) {
      historyIndexRef.current += 1;
      const target = historyRef.current[historyIndexRef.current];
      setTransitionDirection('down');
      syncAdjacentGames();
      return target ? (index.byId.get(target.id)?.game ?? target) : null;
    }

    const activeId = historyRef.current[historyIndexRef.current]?.id ?? currentGameId ?? null;
    if (forwardQueueRef.current.length === 0) {
      const didCycle = refillForwardQueue(activeId);
      if (didCycle) flashCycledNotice();
    }

    let nextIdx = forwardQueueRef.current.findIndex(g => g.id !== activeId);
    if (nextIdx === -1) {
      const didCycle = refillForwardQueue(activeId);
      if (didCycle) flashCycledNotice();
      nextIdx = forwardQueueRef.current.findIndex(g => g.id !== activeId);
    }

    const popped =
      nextIdx >= 0
        ? forwardQueueRef.current.splice(nextIdx, 1)[0] ?? null
        : index.items.find(item => item.id !== activeId)?.game ?? index.items[0]?.game ?? null;
    if (!popped) return null;

    const fresh = index.byId.get(popped.id)?.game ?? popped;
    seenIdsRef.current.add(fresh.id);
    if (historyRef.current.length === 0 && currentGameId) {
      const anchorGame = index.byId.get(currentGameId)?.game;
      if (anchorGame && anchorGame.id !== fresh.id) {
        historyRef.current = [anchorGame, fresh];
      } else {
        historyRef.current = [fresh];
      }
    } else {
      historyRef.current = [...historyRef.current, fresh];
    }
    historyIndexRef.current = historyRef.current.length - 1;
    setTransitionDirection('down');

    if (forwardQueueRef.current.length < PREFETCH_THRESHOLD) {
      const didCycle = refillForwardQueue(fresh.id);
      if (didCycle) flashCycledNotice();
    }
    syncAdjacentGames();
    return fresh;
  }, [currentGameId, flashCycledNotice, refillForwardQueue, syncAdjacentGames]);

  const goPrevious = useCallback((): GameCard | null => {
    const index = poolIndexRef.current;
    if (index.totalCount === 0 || historyIndexRef.current <= 0) return null;

    historyIndexRef.current -= 1;
    const target = historyRef.current[historyIndexRef.current];
    setTransitionDirection('up');
    syncAdjacentGames();
    return target ? (index.byId.get(target.id)?.game ?? target) : null;
  }, [syncAdjacentGames]);

  const updateGameRecord = useCallback((updated: GameCard) => {
    setPoolGames(prev => {
      const idx = prev.findIndex(item => item.id === updated.id);
      if (idx === -1) return [...prev, updated];
      const next = prev.slice();
      next[idx] = updated;
      return next;
    });
    historyRef.current = historyRef.current.map(item => (item.id === updated.id ? updated : item));
    forwardQueueRef.current = forwardQueueRef.current.map(item =>
      item.id === updated.id ? updated : item,
    );
    syncAdjacentGames();
  }, [syncAdjacentGames]);

  // Seed the forward queue on landing so even the first Surprise Me click opens a warmed game.
  useEffect(() => {
    if (!enabled || poolIndex.totalCount === 0) return;
    if (forwardQueueRef.current.length === 0 && historyRef.current.length === 0) {
      refillForwardQueue(null);
      syncAdjacentGames();
    }
  }, [enabled, poolIndex.totalCount, refillForwardQueue, syncAdjacentGames]);

  // Idle preload cover images, server ZIP caches (?warm=1), and external origins for upcoming feed games.
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const seen = new Set<string>(currentGameId ? [currentGameId] : []);
    const candidates: GameCard[] = [];
    const pushUnique = (item: GameCard | null | undefined) => {
      if (!item || seen.has(item.id)) return;
      seen.add(item.id);
      candidates.push(item);
    };

    if (!currentGameId) {
      for (const item of forwardQueueRef.current.slice(0, 2)) {
        pushUnique(item);
      }
    } else {
      const aheadLimit = 4;
      const futureHistory =
        historyIndexRef.current >= 0 && historyIndexRef.current < historyRef.current.length - 1
          ? historyRef.current.slice(historyIndexRef.current + 1)
          : [];
      for (const item of [...futureHistory, ...forwardQueueRef.current]) {
        if (candidates.length >= aheadLimit) break;
        pushUnique(item);
      }
      const prevCandidate =
        historyIndexRef.current > 0
          ? historyRef.current[historyIndexRef.current - 1]
          : null;
      pushUnique(prevCandidate);
    }
    if (candidates.length === 0) return;

    const preload = () => {
      for (const candidate of candidates) {
        const imgUrl = coverUrl(candidate);
        if (imgUrl && typeof Image !== 'undefined') {
          const img = new Image();
          img.decoding = 'async';
          img.src = imgUrl;
        }
        if (!candidate.external && candidate.source !== 'mine') {
          prefetchGameFrameUrl(candidate.id, { warm: true });
        }
        if (candidate.external?.url && typeof document !== 'undefined') {
          try {
            const origin = new URL(candidate.external.url).origin;
            if (!document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)) {
              const link = document.createElement('link');
              link.rel = 'preconnect';
              link.href = origin;
              link.crossOrigin = 'anonymous';
              document.head.appendChild(link);
            }
          } catch {
            /* Ignore malformed external URL. */
          }
        }
      }
    };

    const delayMs = currentGameId ? 350 : 600;
    if ('requestIdleCallback' in window && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preload, { timeout: currentGameId ? 800 : 1200 });
      return () => window.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(preload, delayMs);
    return () => window.clearTimeout(timer);
  }, [enabled, currentGameId, poolIndex.totalCount, adjacentGames.next?.id, adjacentGames.prev?.id]);

  return {
    poolIndex,
    currentGame,
    nextGame: adjacentGames.next,
    nextGames: adjacentGames.nextGames,
    previousGame: adjacentGames.prev,
    canGoPrevious: adjacentGames.prev !== null,
    totalPoolCount: poolIndex.totalCount,
    transitionDirection,
    cycledNotice,
    syncExternalGame,
    pickSurpriseGame,
    goNext,
    goPrevious,
    updateGameRecord,
  };
}
