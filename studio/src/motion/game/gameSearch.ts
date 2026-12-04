import {
  normalizeSearchText,
  parseSearchQuery,
  rankSearchResults,
  scoreSearchDocument,
  type SearchDocumentInput,
} from '../../../../shared/fuzzy-search';
import { compareGameCatalogOrder, type GameCard } from '../../../../shared/game-contract';
import type { Translate } from '../../i18n/messages';
import { genreLabels, isTopEarningGame, TOP_EARNING_TAG } from './gameCatalog';

export type GameSearchFallbackKind = 'none' | 'cross-category' | 'similar' | 'popular';

export interface GameSearchResult {
  /** Primary exact/synonym/fuzzy matches inside the current filtered scope. */
  readonly matches: GameCard[];
  /** Non-empty only when `matches` is empty and a search query was entered. */
  readonly fallbackKind: GameSearchFallbackKind;
  readonly fallbackGames: GameCard[];
}

export const GAME_POPULAR_SEARCH_TOPICS_ZH: readonly string[] = [
  '策略塔防',
  '3D 赛车',
  '肉鸽割草',
  '消除合成',
  '跑酷',
  '模拟经营',
];

export const GAME_POPULAR_SEARCH_TOPICS_EN: readonly string[] = [
  'Tower Defense',
  '3D Racing',
  'Roguelike',
  'Match & Merge',
  'Parkour',
  'Tycoon',
];

export function popularGameSearchTopics(locale: string): readonly string[] {
  return locale.startsWith('zh') ? GAME_POPULAR_SEARCH_TOPICS_ZH : GAME_POPULAR_SEARCH_TOPICS_EN;
}

export function buildGameSearchDoc(game: GameCard, locale: string, t: Translate): SearchDocumentInput {
  return {
    id: game.id,
    title: game.i18n?.[locale]?.title ?? game.title,
    subtitle: t(genreLabels[game.genre]),
    description: game.i18n?.[locale]?.description ?? game.description,
    tags: [
      game.genre,
      genreLabels[game.genre],
      ...(game.style ? [game.style] : []),
      ...(game.setting ? [game.setting] : []),
      ...(game.tags ?? []),
      ...(isTopEarningGame(game) ? [TOP_EARNING_TAG, t('Top earning')] : []),
    ],
    aliases: [
      game.title,
      game.description,
      ...Object.values(game.i18n ?? {}).flatMap(loc => [loc?.title ?? '', loc?.description ?? '']),
    ],
  };
}

function charBigrams(text: string): Set<string> {
  const compact = text.replace(/\s+/g, '');
  if (!compact) return new Set();
  if (compact.length === 1) return new Set([compact]);
  const out = new Set<string>();
  for (let i = 0; i < compact.length - 1; i++) out.add(compact.slice(i, i + 2));
  return out;
}

/**
 * Relaxed similarity scorer used only when strict `rankSearchResults` returns 0.
 * Finds games sharing partial sub-terms, individual CJK characters, or character bigrams
 * so users searching non-1:1 phrasing still discover closely related playable games.
 */
function relaxedGameSimilarity(doc: SearchDocumentInput, query: string): number {
  const normalized = normalizeSearchText(query);
  if (!normalized) return 0;

  const haystack = normalizeSearchText([
    doc.title ?? '',
    doc.subtitle ?? '',
    doc.description ?? '',
    ...(doc.tags ?? []),
    ...(doc.aliases ?? []),
  ].join(' '));
  if (!haystack) return 0;
  const compactHay = haystack.replace(/\s+/g, '');

  let score = 0;
  const parsed = parseSearchQuery(query);

  // 1. Any individual concept group (or its synonym/related variants) matching on its own
  if (parsed.groups.length > 1) {
    for (const group of parsed.groups) {
      const singleScore = scoreSearchDocument(doc, group.raw);
      if (singleScore > 0) score += singleScore * 0.6;
    }
  }

  // 2. Partial CJK character & bigram overlap
  const cjkChars = [...new Set(normalized.match(/[\u4e00-\u9fff]/g) ?? [])];
  if (cjkChars.length > 0) {
    let charHits = 0;
    for (const ch of cjkChars) {
      if (compactHay.includes(ch)) charHits++;
    }
    if (charHits > 0) score += (charHits / cjkChars.length) * 1.4;

    const qBigrams = charBigrams(cjkChars.join(''));
    let bigramHits = 0;
    for (const bg of qBigrams) {
      if (compactHay.includes(bg)) bigramHits++;
    }
    if (bigramHits > 0) score += bigramHits * 1.2;
  }

  // 3. Relaxed ASCII word / prefix overlap (>= 3 chars on token boundaries so gibberish never false-matches)
  const hayTokens = haystack.match(/[a-z0-9]{3,}/g) ?? [];
  const asciiTokens = normalized.match(/[a-z0-9]{3,}/g) ?? [];
  for (const tok of asciiTokens) {
    if (hayTokens.some(ht => ht === tok)) {
      score += 0.9;
    } else if (tok.length >= 4 && hayTokens.some(ht => ht.startsWith(tok.slice(0, 4)) || (ht.length >= 4 && tok.startsWith(ht)))) {
      score += 0.45;
    }
  }

  return score;
}

/**
 * Picks diverse, curated popular games when a query has no direct or relaxed matches.
 */
function pickPopularFallbackGames(pool: readonly GameCard[], limit: number): GameCard[] {
  const ordered = [...pool].sort(compareGameCatalogOrder);
  const picked: GameCard[] = [];
  const genreCounts = new Map<string, number>();

  for (const game of ordered) {
    if (picked.length >= limit) break;
    const count = genreCounts.get(game.genre) ?? 0;
    if (count >= 2) continue;
    picked.push(game);
    genreCounts.set(game.genre, count + 1);
  }
  if (picked.length < limit) {
    const used = new Set(picked.map(g => g.id));
    for (const game of ordered) {
      if (picked.length >= limit) break;
      if (used.has(game.id)) continue;
      picked.push(game);
      used.add(game.id);
    }
  }
  return picked;
}

export function searchGamesWithFallback(
  scopedGames: readonly GameCard[],
  allPublishedGames: readonly GameCard[],
  query: string,
  options: {
    locale: string;
    t: Translate;
    isFilteredCategory: boolean;
    fallbackLimit?: number;
  },
): GameSearchResult {
  const needle = query.trim();
  const limit = options.fallbackLimit ?? 6;
  if (!needle) {
    return { matches: [...scopedGames], fallbackKind: 'none', fallbackGames: [] };
  }

  const toDoc = (game: GameCard) => buildGameSearchDoc(game, options.locale, options.t);
  const primary = rankSearchResults(scopedGames, needle, toDoc).map(r => r.item);
  if (primary.length > 0) {
    return { matches: primary, fallbackKind: 'none', fallbackGames: [] };
  }

  // Fallback 1: If user searched inside a single category tab, check all published games.
  if (options.isFilteredCategory && allPublishedGames.length > scopedGames.length) {
    const cross = rankSearchResults(allPublishedGames, needle, toDoc).map(r => r.item);
    if (cross.length > 0) {
      return {
        matches: [],
        fallbackKind: 'cross-category',
        fallbackGames: cross.slice(0, Math.max(limit, 8)),
      };
    }
  }

  // Fallback 2: Relaxed partial-term / character-similarity match across all published games.
  const searchPool = allPublishedGames.length > 0 ? allPublishedGames : scopedGames;
  const relaxed = searchPool
    .map((game, index) => ({ game, score: relaxedGameSimilarity(toDoc(game), needle), index }))
    .filter(entry => entry.score >= 0.45)
    .sort((a, b) => (b.score - a.score) || (a.index - b.index))
    .slice(0, limit)
    .map(entry => entry.game);

  if (relaxed.length > 0) {
    return { matches: [], fallbackKind: 'similar', fallbackGames: relaxed };
  }

  // Fallback 3: Curated diverse popular games so the user never hits a dead blank wall.
  return {
    matches: [],
    fallbackKind: 'popular',
    fallbackGames: pickPopularFallbackGames(searchPool, limit),
  };
}

export function buildGameSearchCreatePrompt(query: string, locale: string): string {
  const q = query.trim();
  if (!q) return '';
  return locale.startsWith('zh')
    ? `帮我做一款「${q}」主题的可玩小游戏，玩法流畅、上手简单、画面精致。`
    : `Create a playable "${q}" game with crisp controls, clear goals, and polished visuals.`;
}
