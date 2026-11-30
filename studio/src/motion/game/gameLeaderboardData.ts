// Game market leaderboards: several side-by-side ranked columns, one per dimension.
//
// Data contract. The shape below mirrors the planned `GET /motion-api/game-rankings?board=<id>&window=<7d|30d>`
// response so the UI does not change when the backend arrives:
//   { board, window, updatedAt, formulaVersion, items: [{ rank, prevRank, gameId, metric: { value, unit } }] }
// Until that endpoint exists every board is built in the browser:
//   - `monetize` is a curated list (portrait money-making templates suited to WeChat Mini Games), not a ranking.
//   - `new` and `social` use real catalogue data (template createdAt, views on the creator's original X post).
//   - `origin_earn`, `hot` and `remix` need data that is not collected yet (public chart positions entered by
//     operations, cloud remix lineage, verified plays). They render deterministic placeholder values marked
//     `data: 'mock'`. The UI does not label them (product decision 2026-11-30); tracking tags their events as mock, and
//     they must be replaced with real data before release.
// TODO(backend): replace `buildGameLeaderboards` with a fetch of /motion-api/game-rankings once it exists, keeping
// the local builder as the offline fallback. Seeded like counts are never used for ranking or display.
import type { GameCard } from '../../../../shared/game-contract';
import { communityPostViews, isMarketGame, isTopEarningGame } from './gameCatalog';

export const leaderboardIds = ['monetize', 'new', 'social', 'origin_earn', 'hot', 'remix'] as const;
export type LeaderboardId = typeof leaderboardIds[number];
export type LeaderboardData = 'live' | 'curated' | 'mock';
export type LeaderboardMetricUnit = 'genre' | 'date' | 'views' | 'chart_rank' | 'remixers' | 'remixes';

export interface LeaderboardEntry {
  rank: number;
  /** Rank in the previous window; null for a new entry. Only the backend will know this. */
  prevRank: number | null;
  game: GameCard;
  metric: { value: number | string; unit: LeaderboardMetricUnit };
}

export interface GameLeaderboard {
  id: LeaderboardId;
  data: LeaderboardData;
  entries: LeaderboardEntry[];
}

/** Planned backend response for one board (not implemented yet; see the header comment). */
export interface GameRankingsResponse {
  board: LeaderboardId;
  window: '7d' | '30d';
  updatedAt: string;
  formulaVersion: string;
  items: { rank: number; prevRank: number | null; gameId: string; metric: { value: number | string; unit: LeaderboardMetricUnit } }[];
}

export const LEADERBOARD_SIZE = 10;

/**
 * Games whose name, characters or art imitate a commercial game or film stay in the template grid but are kept off every
 * board until they are renamed or re-skinned (gameplay alone is fine). Source: the IP notes in shared/community-more-games.json
 * and the template names, reviewed 2026-11-30. TODO(content): move this to a per-game `ipStatus` field.
 */
export const LEADERBOARD_IP_EXCLUDED = new Set([
  'plants-vs-zombies', 'merge-plants-zombies', 'archero-bow-legend',
  'community-maad-maxxing', 'community-starfall-moba', 'community-rambo-dino', 'community-i-would-have-gotten-away', 'community-tennis-go-wild',
]);

const listed = (game: GameCard) => isMarketGame(game) && !LEADERBOARD_IP_EXCLUDED.has(game.id);

/** A stable pseudo-random order per board so sample columns do not all show the same games. */
function hashed(id: string, salt: string) {
  let h = 2166136261;
  for (const char of salt + id) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}
const sampleOrder = (games: GameCard[], salt: string) => [...games].sort((a, b) => hashed(a.id, salt) - hashed(b.id, salt));

const ranked = (games: GameCard[], metric: (game: GameCard, index: number) => LeaderboardEntry['metric']): LeaderboardEntry[] =>
  games.slice(0, LEADERBOARD_SIZE).map((game, index) => ({ rank: index + 1, prevRank: null, game, metric: metric(game, index) }));

/** Build every board from the games the market already has. `all` is the market list (community games first). */
export function buildGameLeaderboards(all: GameCard[]): GameLeaderboard[] {
  const games = all.filter(listed);
  const templates = games.filter(game => !game.external);

  // Monetize: portrait money-making templates in the catalogue's curated order, the format WeChat Mini Games use.
  const monetize = templates.filter(game => game.orientation === 'portrait' && isTopEarningGame(game));

  // New: most recently added first; the catalogue order breaks ties between games added the same day.
  const fresh = games.map((game, index) => ({ game, index }))
    .sort((a, b) => b.game.createdAt.localeCompare(a.game.createdAt) || a.index - b.index).map(item => item.game);

  // Social: views on the creator's original post, for games that play inside OpenGame.
  const social = games.filter(game => (communityPostViews.get(game.id) ?? 0) > 0)
    .sort((a, b) => (communityPostViews.get(b.id) ?? 0) - (communityPostViews.get(a.id) ?? 0));

  // Sample boards. Values decrease with rank so the column reads like a real chart; they are not measurements.
  const originEarn = sampleOrder(templates.filter(isTopEarningGame), 'origin_earn');
  const hot = sampleOrder(templates, 'hot');
  const remix = sampleOrder(templates, 'remix');

  return [
    { id: 'monetize', data: 'curated', entries: ranked(monetize, game => ({ value: game.genre, unit: 'genre' })) },
    { id: 'new', data: 'live', entries: ranked(fresh, game => ({ value: game.createdAt, unit: 'date' })) },
    { id: 'social', data: 'live', entries: ranked(social, game => ({ value: communityPostViews.get(game.id) ?? 0, unit: 'views' })) },
    { id: 'origin_earn', data: 'mock', entries: ranked(originEarn, (_, index) => ({ value: index + 1 + Math.floor(index / 3), unit: 'chart_rank' })) },
    { id: 'hot', data: 'mock', entries: ranked(hot, (_, index) => ({ value: Math.round(1280 * 0.78 ** index), unit: 'remixers' })) },
    { id: 'remix', data: 'mock', entries: ranked(remix, (_, index) => ({ value: Math.max(3, Math.round(64 * 0.74 ** index)), unit: 'remixes' })) },
  ];
}

/**
 * MOCK: built-in templates carry no creator yet, so the preview shows sample UGC handles. These are not real users.
 * TODO(backend): replace with `author{id, handle, claimed}` from GET /motion-api/game-rankings.
 */
const sampleCreators = ['@小鹿做游戏', '@pixel_lin', '@橘子汽水工作室', '@moonbyte', '@阿杰的游戏铺', '@nightowl_dev', '@一只咸鱼不想写码', '@tofu_games', '@星野Hoshino', '@jiayi.makes'];
export function leaderboardAuthor(game: GameCard): { handle: string; mock: boolean } {
  if (game.external?.author) return { handle: game.external.author, mock: false };
  let h = 0;
  for (const char of game.id) h = (Math.imul(h, 31) + char.charCodeAt(0)) >>> 0;
  return { handle: sampleCreators[h % sampleCreators.length], mock: true };
}
