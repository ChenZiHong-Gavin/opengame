// Game Studio reports: the try → remix/create → hand off → play → share funnel. Every report is
// page_name=creative_studio with studio_id=game, like the other creative studios. Titles, briefs, prompts,
// instructions and links never leave the browser; only catalogue ids, UUIDs and fixed categories do.
import type { GameCard } from '../../../../shared/game-contract';
import { rememberActiveTemplateAttribution } from '../entitlementAttribution';
import { newTrackingId, optionId, searchKeyword, send, slugField, type Fields } from '../reporting';

type Click = Fields<'ui_click'>;
type GameArea = Extract<Click['area'], `game_${string}`>;
type Action = Fields<'game_action_result'>['action'];
type Outcome = Fields<'game_action_result'>['outcome'];

const studio = { page_name: 'creative_studio', studio_id: 'game' } as const;
const gameId = /^[A-Za-z0-9_.-]{1,128}$/;
const gameSource = (game: GameCard) => game.external ? 'community' as const : game.source;
const rememberGameTemplate = (game?: GameCard | null) => {
  if (!game || gameSource(game) === 'mine' || !gameId.test(game.id)) return;
  rememberActiveTemplateAttribution({ gameId: game.id });
};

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

export type LeaderboardOrigin = {
  id: NonNullable<Click['leaderboard_id']>;
  data: NonNullable<Click['leaderboard_data']>;
};

export function reportGameClick(area: GameArea, element: Click['element'], game?: GameCard | null,
  extra: Pick<Click, 'game_option_kind' | 'game_view' | 'selected' | 'position' | 'filter_value' | 'collection_id' | 'hub_id' | 'leaderboard_id' | 'leaderboard_data'> = {}) {
  rememberGameTemplate(game);
  send('ui_click', { ...studio, area, element, ...(game ? gameFields(game) : {}), ...extra });
}

/** One click in the remix panel (looks, numbers, make it mine, Agent hand-offs). `value` is a look or number id, never free text. */
export function reportGameRemixClick(
  element: Extract<Click['element'], 'skin_option' | 'param_slider' | 'reset_params' | 'make_mine' | 'compare_toggle' | 'swap_hero' | 'agent_suggestion' | 'share_copy' | 'remix_again' | 'play_new_version' | 'hero_option' | 'hero_ai_open' | 'hero_ai_generate' | 'hero_ai_keep_current' | 'theme_ai_open' | 'theme_ai_generate' | 'theme_ai_keep_current'>,
  game?: GameCard | null, value?: string, position?: number) {
  send('ui_click', { ...studio, area: 'game_remix', element, ...(game ? gameFields(game) : {}), ...(value ? optionId(value) : {}), ...(position ? { position } : {}) });
}

/** A remix-aware game told the Studio it is playable (`remix_ready`, with the time since its frame was asked for) or that a level was cleared. */
export function reportGameRemixResult(action: 'remix_ready' | 'level_clear' | 'hero_ai_generate' | 'hero_ai_sign_in' | 'theme_ai_generate' | 'theme_ai_sign_in', game?: GameCard | null, durationMs?: number, outcome: Outcome = 'success', model?: string) {
  send('game_action_result', { ...studio, action, outcome, ...(model ? { model_id: model } : {}), ...(game ? gameFields(game) : {}), ...(durationMs !== undefined ? { duration_ms: Math.max(0, Math.round(durationMs)) } : {}) });
}

/** The remix panel became visible beside a template trial or a copy. */
export function reportGameRemixShown(game: GameCard) {
  send('surface_view', { ...studio, area: 'game_remix', element: 'detail', ...gameFields(game) });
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
  rememberGameTemplate(game);
  send('game_action_result', { ...studio, action, outcome, ...gameFields(game) });
}

export function reportGameDetailShown(game: GameCard) {
  rememberGameTemplate(game);
  send('surface_view', { ...studio, area: 'game_detail', element: 'detail', ...gameFields(game) });
}

export function reportGameHandoffShown(game: GameCard) {
  send('surface_view', { ...studio, area: 'game_handoff', element: 'handoff', ...gameFields(game) });
}

export function reportGameAssetClick(element: Extract<Click['element'], 'open_game' | 'view_all_games' | 'open_game_studio'>, game?: GameCard | null) {
  send('ui_click', { page_name: 'assets', area: 'assets_library', element, ...(game ? gameFields(game) : {}) });
}

/** Wait after the last keystroke before recording an implicit market search. */
export const GAME_SEARCH_SETTLE_MS = 1500;

const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Single non-CJK characters (such as a lone Latin letter or digit mid-typing or
 * mid-backspace) are incomplete fragments rather than settled search queries.
 */
export function isReportableGameSearchQuery(query: string): boolean {
  const keyword = searchKeyword(query);
  if (!keyword) return false;
  return keyword.length >= 2 || CJK_CHAR_RE.test(keyword);
}

export function reportGameSearch(searchId: string, query: string, resultCount: number, category?: string) {
  if (!isReportableGameSearchQuery(query)) return;
  const keyword = searchKeyword(query);
  send('game_search_result', {
    ...studio, area: 'game_market', search_id: searchId, search_keyword: keyword,
    query_length: query.trim().length, result_count: resultCount, outcome: 'success',
    ...(category && category !== 'all' ? optionId(category) : {}),
  });
}

type Leaderboard = LeaderboardOrigin;

/** One leaderboard column became visible (at least half on screen for a second); reported once per column per visit. */
export function reportLeaderboardShown(board: Leaderboard) {
  send('surface_view', { ...studio, area: 'game_leaderboard', element: 'leaderboard', leaderboard_id: board.id, leaderboard_data: board.data });
}

/** A game opened from a leaderboard; `position` is its 1-based rank in that column. */
export function reportLeaderboardClick(board: Leaderboard, rank: number, game: GameCard) {
  rememberGameTemplate(game);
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
  rememberGameTemplate(game);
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

/** The live global trend board became visible; reported once per visit. */
export function reportTrendBoardShown() {
  send('surface_view', {
    ...studio, area: 'game_leaderboard', element: 'leaderboard',
    leaderboard_id: 'trend_board', leaderboard_data: 'live',
  });
}

/** A live global trend board row was used to start an original game (desensitized mechanic slug only, never titles). */
export function reportTrendBoardCreateClick(mechanicId: string, rank: number) {
  send('ui_click', {
    ...studio, area: 'game_leaderboard', element: 'try_prompt',
    leaderboard_id: 'trend_board', leaderboard_data: 'live', position: rank,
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

type CommunityItem = { id: string; type: NonNullable<Click['news_type']>; sourceType: 'primary' | 'official' | 'reported' };

/** The Community tab of Discover templates was opened; reported once each time the tab is shown, with how many items it holds
 * and how many of them arrived since this browser last opened the tab (0 on a first visit). */
export function reportCommunityShown(itemCount: number, newCount: number) {
  send('surface_view', { ...studio, area: 'game_community', element: 'library', news_item_count: itemCount, news_new_count: newCount });
}

/** A Community filter changed. `filter_value` is `<kind>-<value>` from fixed lists (for example `type-earnings`, `region-cn`). */
export function reportCommunityFilter(kind: 'type' | 'platform' | 'region' | 'scope' | 'topic' | 'board' | 'range', value: string) {
  send('ui_click', { ...studio, area: 'game_community', element: 'filter_option', ...slugField('filter_value', `${kind}-${value}`) });
}

/** The original post of a Community item was opened; `position` is its 1-based place in the filtered feed. */
export function reportCommunitySourceClick(item: CommunityItem, position: number) {
  send('ui_click', {
    ...studio, area: 'game_community', element: 'open_news_source', position,
    ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
  });
}

/** "Make one like this" on a Community item seeded the composer. Only the item id and its kind are sent, never the prompt. */
export function reportCommunityCreateClick(item: CommunityItem, position: number) {
  send('ui_click', {
    ...studio, area: 'game_community', element: 'try_prompt', position,
    ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
  });
}

/** The next page of the Community feed was requested. */
export function reportCommunityShowMore() {
  send('ui_click', { ...studio, area: 'game_community', element: 'load_more' });
}

/** A hot topic was picked from the ranked list; `position` is its 1-based rank. The topic is a fixed catalogue slug. */
export function reportCommunityTopicClick(topicId: string, position: number) {
  send('ui_click', { ...studio, area: 'game_community', element: 'open_news_topic', position, ...slugField('filter_value', topicId) });
}

/** A community was followed (`selected: true`) or unfollowed. The community is a game platform id from a fixed list. */
export function reportCommunityFollow(communityId: string, followed: boolean) {
  send('ui_click', { ...studio, area: 'game_community', element: 'follow_community', selected: followed, ...slugField('filter_value', communityId) });
}

/** A post was liked (`selected: true`) or unliked on OpenGame. Only the item id and its kind are sent. */
export function reportCommunityLike(item: CommunityItem, position: number, liked: boolean) {
  send('ui_click', {
    ...studio, area: 'game_community', element: 'like_post', position, selected: liked,
    ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
  });
}

/** A post was opened inside the Community tab; `position` is its 1-based place in the list it was opened from. */
export function reportCommunityPostOpen(item: CommunityItem, position: number) {
  send('ui_click', {
    ...studio, area: 'game_community', element: 'open_post', position,
    ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
  });
}

/** An emoji reaction was added (`selected: true`) or removed on a post. The reaction is an id from a fixed list. */
export function reportCommunityReaction(item: CommunityItem, reaction: string, on: boolean) {
  send('ui_click', {
    ...studio, area: 'game_community', element: 'react_post', selected: on,
    ...slugField('news_item_id', item.id), news_type: item.type, ...slugField('filter_value', reaction),
  });
}

/** A game suggested beside a post was opened to play; `position` is its 1-based place in the suggestions. */
export function reportCommunityRelatedGame(item: CommunityItem, game: GameCard, position: number) {
  send('ui_click', {
    ...studio, area: 'game_community', element: 'open_game', position, ...gameFields(game),
    ...slugField('news_item_id', item.id), news_type: item.type,
  });
}
