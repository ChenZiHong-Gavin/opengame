// Game Studio reports: the try → remix/create → hand off → play → share funnel. Every report is
// page_name=creative_studio with studio_id=game, like the other creative studios. Titles, briefs, prompts,
// instructions and links never leave the browser; only catalogue ids, UUIDs and fixed categories do.
import type { GameCard } from '../../../../shared/game-contract';
import { newTrackingId, optionId, searchKeyword, send, slugField, type Fields } from '../reporting';

type Click = Fields<'ui_click'>;
type GameArea = Extract<Click['area'], `game_${string}`>;
type Action = Fields<'game_action_result'>['action'];
type Outcome = Fields<'game_action_result'>['outcome'];

const studio = { page_name: 'creative_studio', studio_id: 'game' } as const;
const gameId = /^[A-Za-z0-9_.-]{1,128}$/;
const gameSource = (game: GameCard) => game.external ? 'community' as const : game.source;

/** The bounded description of one game. A malformed id is left out rather than rewritten. */
export function gameFields(game: GameCard) {
  return {
    ...(gameId.test(game.id) ? { game_id: game.id } : {}),
    game_source: gameSource(game),
    ...slugField('game_genre', game.genre),
    game_status: game.status,
    game_orientation: game.orientation === 'portrait' ? 'portrait' as const : 'landscape' as const,
    multiplayer: Boolean(game.multiplayer),
  };
}

export function reportGameClick(area: GameArea, element: Click['element'], game?: GameCard | null,
  extra: Pick<Click, 'game_option_kind' | 'game_view' | 'selected' | 'position' | 'filter_value' | 'collection_id' | 'hub_id'> = {}) {
  send('ui_click', { ...studio, area, element, ...(game ? gameFields(game) : {}), ...extra });
}

export function reportGameCollectionBannerView(collectionId: string) {
  send('surface_view', {
    ...studio,
    area: 'game_market',
    element: 'banner',
    ...slugField('collection_id', collectionId),
    ...slugField('hub_id', collectionId),
  });
}

export type GameBrief = { genre: string | null; style: string | null; setting: string | null; orientation: 'landscape' | 'portrait'; multiplayer: boolean; playableAd: boolean; hasPrompt: boolean };

/** One Start building or Remix attempt, reported once the local game service answered (or could not be reached). */
export function reportGameCreate(route: 'brief' | 'remix', result: { game: GameCard; handoff: 'super_agent' | 'detail' } | { error: 'service_unavailable' | 'rejected' },
  input: { brief?: GameBrief; source?: GameCard }) {
  const { brief, source } = input;
  send('game_create_result', {
    ...studio, create_attempt_id: newTrackingId(), create_route: route,
    ...('game' in result ? { outcome: 'success' as const, handoff: result.handoff, ...gameFields(result.game) } : { outcome: 'failure' as const, error_kind: result.error }),
    ...(brief ? {
      ...('game' in result ? {} : { ...slugField('game_genre', brief.genre ?? undefined), game_orientation: brief.orientation, multiplayer: brief.multiplayer }),
      ...slugField('game_style', brief.style ?? undefined), ...slugField('game_setting', brief.setting ?? undefined),
      has_prompt: brief.hasPrompt, playable_ad: brief.playableAd,
    } : {}),
    ...(source ? { ...(gameId.test(source.id) ? { source_game_id: source.id } : {}), source_game_source: gameSource(source) } : {}),
  });
}

export function reportGameAction(action: Action, outcome: Outcome, game: GameCard) {
  send('game_action_result', { ...studio, action, outcome, ...gameFields(game) });
}

export function reportGameDetailShown(game: GameCard) {
  send('surface_view', { ...studio, area: 'game_detail', element: 'detail', ...gameFields(game) });
}

export function reportGameHandoffShown(game: GameCard) {
  send('surface_view', { ...studio, area: 'game_handoff', element: 'handoff', ...gameFields(game) });
}

export function reportGameAssetClick(element: Extract<Click['element'], 'open_game' | 'view_all_games' | 'open_game_studio'>, game?: GameCard | null) {
  send('ui_click', { page_name: 'assets', area: 'assets_library', element, ...(game ? gameFields(game) : {}) });
}

export function reportGameSearch(searchId: string, query: string, resultCount: number, category?: string) {
  const keyword = searchKeyword(query);
  if (!keyword) return;
  send('game_search_result', {
    ...studio, area: 'game_market', search_id: searchId, search_keyword: keyword,
    query_length: query.trim().length, result_count: resultCount, outcome: 'success',
    ...(category && category !== 'all' ? optionId(category) : {}),
  });
}

type Leaderboard = { id: NonNullable<Click['leaderboard_id']>; data: NonNullable<Click['leaderboard_data']> };

/** One leaderboard column became visible (at least half on screen for a second); reported once per column per visit. */
export function reportLeaderboardShown(board: Leaderboard) {
  send('surface_view', { ...studio, area: 'game_leaderboard', element: 'leaderboard', leaderboard_id: board.id, leaderboard_data: board.data });
}

/** A game opened from a leaderboard; `position` is its 1-based rank in that column. */
export function reportLeaderboardClick(board: Leaderboard, rank: number, game: GameCard) {
  send('ui_click', { ...studio, area: 'game_leaderboard', element: 'open_game', leaderboard_id: board.id, leaderboard_data: board.data, position: rank, ...gameFields(game) });
}

/** The Leaderboards tab of Discover templates was opened; reported once each time the tab is shown. */
export function reportLeaderboardTabShown() {
  send('surface_view', { ...studio, area: 'game_leaderboard', element: 'library' });
}

/** A board chip above the leaderboards was pressed to jump to that board. */
export function reportLeaderboardChipClick(board: Leaderboard) {
  send('ui_click', { ...studio, area: 'game_leaderboard', element: 'collection_tab', leaderboard_id: board.id, leaderboard_data: board.data });
}

/** Inline Remix pressed directly on a leaderboard row. */
export function reportLeaderboardRemix(board: Leaderboard, rank: number, game: GameCard) {
  send('ui_click', { ...studio, area: 'game_leaderboard', element: 'remix_game', leaderboard_id: board.id, leaderboard_data: board.data, position: rank, ...gameFields(game) });
}

/** Region selector changed on the Leaderboards tab (slug id only, never free text). */
export function reportLeaderboardRegionChange(region: string) {
  send('ui_click', { ...studio, area: 'game_leaderboard', element: 'filter_option', ...slugField('filter_value', region) });
}

/** A blue-ocean gameplay opportunity row was used to seed an original game prompt (mechanic slug only, never prompts). */
export function reportLeaderboardOpportunityClick(mechanicId: string, rank: number) {
  send('ui_click', {
    ...studio, area: 'game_leaderboard', element: 'try_prompt',
    leaderboard_id: 'opportunities', leaderboard_data: 'live', position: rank,
    ...slugField('filter_value', mechanicId),
  });
}

/** The earnings news block in game info became visible; counts only, never names, amounts or links. */
export function reportGameNewsShown(game: GameCard, itemCount: number, sample: boolean) {
  send('surface_view', { ...studio, area: 'game_news', element: 'news', ...gameFields(game), news_item_count: itemCount, news_sample: sample });
}

/** A source link in the earnings news block was opened. */
export function reportGameNewsSourceClick(game: GameCard, item: { id: string; sourceType: 'primary' | 'reported' | 'estimate'; sample?: boolean }, position: number) {
  send('ui_click', {
    ...studio, area: 'game_news', element: 'open_news_source', ...gameFields(game), position,
    ...slugField('news_item_id', item.id), news_source_type: item.sample ? 'sample' : item.sourceType, news_sample: Boolean(item.sample),
  });
}
