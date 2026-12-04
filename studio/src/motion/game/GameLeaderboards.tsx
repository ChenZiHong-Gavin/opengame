import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { isAllowedExternalCoverUrl } from '../../../../shared/external-playable-feed';
import type { GameCard, GameGenre } from '../../../../shared/game-contract';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useCardImpressions } from '../useTemplateImpressions';
import {
  externalCoverProxyUrl,
  getExternalPlayableMetaById,
  isExternalEmbedRemixBlocked,
  reportExternalCoverOriginFailure,
  reportExternalCoverOriginSuccess,
  useExternalCoverOriginHealth,
  warmExternalGameOrigins,
} from './externalPlayableGames';
import { coverUrl, formatPlays, genreCovers, genreLabels, settingCovers } from './gameCatalog';
import {
  buildGameLeaderboards,
  buildOpportunityBoard,
  leaderboardAuthor,
  type GameLeaderboard,
  type LeaderboardEntry,
  type OpportunityEntry,
  type OpportunityLeaderboard,
} from './gameLeaderboardData';
import {
  bundledMarketTrendsSnapshot,
  detectDefaultTrendRegion,
  MARKET_TREND_REGIONS,
  MECHANIC_DESCRIPTORS,
  opportunityPromptForLocale,
  REGION_LABELS,
  type MarketTrendRegion,
  type MarketTrendsSnapshot,
  type MechanicId,
} from './gameMarketTrends';
import {
  reportLeaderboardChipClick,
  reportLeaderboardClick,
  reportLeaderboardOpportunityClick,
  reportLeaderboardRegionChange,
  reportLeaderboardRemix,
  reportLeaderboardShown,
  reportLeaderboardTabShown,
  reportTrendBoardCreateClick,
  type LeaderboardOrigin,
} from './gameTracking';
import {
  canAutoFetchProductTrendBoard,
  mapMarketRegionToTrendBoardRegion,
  useLiveMarketTrendsSnapshot,
  useProductTrendBoardCatalog,
  type ProductTrendBoardCatalog,
} from './gameTrendBoard';
import { MarketTrendBoardSection } from './MarketTrendBoardSection';
import guideHandUrl from './art/guide-hand.webp';
import './gameLeaderboards.css';

export interface OpportunitySelection {
  mechanicId: MechanicId;
  title: string;
  gameGenre: GameGenre;
  orientation: 'portrait' | 'landscape';
  prompt: string;
  seoKeywords: string[];
}

export type LeaderboardViewId = 'trend_board' | 'playable_remix' | 'opportunities';
export type PlayableBoardSortId = 'market_trends' | 'monetize' | 'social' | 'new' | 'h5_playable';

const PLAYABLE_BOARD_META: Record<PlayableBoardSortId, { label: string }> = {
  market_trends: { label: 'Regional gameplay trends' },
  monetize: { label: 'WeChat Mini Game earners' },
  social: { label: 'Viral on social' },
  new: { label: 'New games' },
  h5_playable: { label: 'Global H5 playable' },
};

const PLAYABLE_ORDER_DEFAULT: readonly PlayableBoardSortId[] = ['market_trends', 'social', 'new', 'h5_playable', 'monetize'];
const PLAYABLE_ORDER_CN: readonly PlayableBoardSortId[] = ['market_trends', 'monetize', 'social', 'new', 'h5_playable'];

const CROWDING_LABELS: Record<OpportunityEntry['crowdingLevel'], string> = {
  opportunity: 'Blue ocean',
  balanced: 'Balanced',
  crowded: 'Crowded',
};

/**
 * Unified Game Studio Leaderboards with 3 clear, orthogonal views:
 * 1. Market pulse — live multi-platform R2 trend board with smart build-scope/monetization filters,
 *    rank deltas, cross-matched instant H5 play, inline detail drawer, and IP-safe instant creation.
 * 2. Playable & Remix — 100% instant-play games (OpenGame templates, social hits, verified H5 embeds)
 *    with one-click Play or Remix.
 * 3. Blue-ocean opportunities — regional demand vs. template supply-gap opportunities.
 */
export function GameLeaderboards({
  games,
  externalGames,
  getTitle,
  onOpen,
  onRemix,
  remixingGameId = null,
  onCreateFromTrend,
  trendsSnapshot,
  trendBoardCatalog,
  defaultRegion,
  defaultView,
}: {
  games: GameCard[];
  externalGames?: GameCard[];
  getTitle: (game: GameCard) => string;
  onOpen: (game: GameCard, origin?: LeaderboardOrigin) => void;
  onRemix?: (game: GameCard) => void;
  remixingGameId?: string | null;
  onCreateFromTrend?: (opportunity: OpportunitySelection) => void;
  trendsSnapshot?: MarketTrendsSnapshot;
  trendBoardCatalog?: ProductTrendBoardCatalog;
  defaultRegion?: MarketTrendRegion;
  defaultView?: LeaderboardViewId;
}) {
  const { t, locale } = useI18n();
  const [manualRegion, setManualRegion] = useState<MarketTrendRegion | null>(null);
  const [manualView, setManualView] = useState<LeaderboardViewId | null>(defaultView ?? null);
  const [playableSort, setPlayableSort] = useState<PlayableBoardSortId>('market_trends');
  const detectedRegion = useMemo(
    () => defaultRegion ?? detectDefaultTrendRegion(locale),
    [defaultRegion, locale],
  );
  const region = manualRegion ?? detectedRegion;

  const liveTrendsSnapshot = useLiveMarketTrendsSnapshot(!trendsSnapshot);
  const activeTrendsSnapshot = trendsSnapshot ?? liveTrendsSnapshot ?? bundledMarketTrendsSnapshot;

  const liveTrendBoard = useProductTrendBoardCatalog(!trendBoardCatalog);
  const resolvedTrendBoard = trendBoardCatalog
    ? { catalog: trendBoardCatalog, status: 'ready' as const }
    : liveTrendBoard;

  const trendBoardRegion = mapMarketRegionToTrendBoardRegion(region);

  // Synchronous double-click guards for auto-sent Remix and Create actions.
  const remixPendingRef = useRef(false);
  const remixCooldownTimerRef = useRef<number | null>(null);
  const createPendingRef = useRef(false);
  const createCooldownTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!remixingGameId && remixCooldownTimerRef.current === null) {
      remixPendingRef.current = false;
    }
  }, [remixingGameId]);
  useEffect(() => () => {
    if (typeof window === 'undefined') return;
    if (remixCooldownTimerRef.current !== null) {
      window.clearTimeout(remixCooldownTimerRef.current);
      remixCooldownTimerRef.current = null;
    }
    if (createCooldownTimerRef.current !== null) {
      window.clearTimeout(createCooldownTimerRef.current);
      createCooldownTimerRef.current = null;
    }
  }, []);

  const gameBoards = useMemo(
    () => buildGameLeaderboards(games, { region, snapshot: activeTrendsSnapshot, externalGames }),
    [activeTrendsSnapshot, externalGames, games, region],
  );
  const boardsById = useMemo(
    () => new Map<GameLeaderboard['id'], GameLeaderboard>(gameBoards.map(board => [board.id, board])),
    [gameBoards],
  );

  const availablePlayableSorts = useMemo(() => {
    const order = region === 'cn' ? PLAYABLE_ORDER_CN : PLAYABLE_ORDER_DEFAULT;
    return order.filter(id => (boardsById.get(id)?.entries.length ?? 0) > 0);
  }, [boardsById, region]);

  const activePlayableSort: PlayableBoardSortId = availablePlayableSorts.includes(playableSort)
    ? playableSort
    : (availablePlayableSorts[0] ?? 'market_trends');
  const activePlayableBoard = boardsById.get(activePlayableSort) ?? null;

  const fallbackTemplateFor = useMemo(() => {
    const byId = new Map(games.map(game => [game.id, game]));
    return (entry: OpportunityEntry) => entry.recommendedTemplateIds
      .map(id => byId.get(id))
      .find((game): game is GameCard => Boolean(game)) ?? null;
  }, [games]);

  const rawOpportunityBoard = useMemo(
    () => buildOpportunityBoard(region, activeTrendsSnapshot),
    [activeTrendsSnapshot, region],
  );
  const opportunityBoard = useMemo<OpportunityLeaderboard>(() => {
    if (onCreateFromTrend) return rawOpportunityBoard;
    const actionable = rawOpportunityBoard.entries
      .filter(entry => Boolean(fallbackTemplateFor(entry)))
      .map((entry, index) => ({ ...entry, rank: index + 1 }));
    return { ...rawOpportunityBoard, entries: actionable };
  }, [fallbackTemplateFor, onCreateFromTrend, rawOpportunityBoard]);

  const trendBoardPendingFetch = !trendBoardCatalog
    && resolvedTrendBoard.status === 'idle'
    && canAutoFetchProductTrendBoard();
  const effectiveTrendBoardStatus = trendBoardPendingFetch ? 'loading' : resolvedTrendBoard.status;

  const hasTrendBoard = resolvedTrendBoard.catalog.items.some(item => Boolean(item.iconUrl))
    || effectiveTrendBoardStatus === 'loading';
  const hasPlayable = Boolean(activePlayableBoard && activePlayableBoard.entries.length > 0);
  const hasOpportunities = opportunityBoard.entries.length > 0;

  const availableViews = useMemo<LeaderboardViewId[]>(() => {
    const views: LeaderboardViewId[] = [];
    if (hasTrendBoard) views.push('trend_board');
    if (hasPlayable) views.push('playable_remix');
    if (hasOpportunities) views.push('opportunities');
    return views;
  }, [hasOpportunities, hasPlayable, hasTrendBoard]);

  // If the trend board fetch settles unavailable/empty and the user lands on a fallback tab,
  // lock that view so a background retry does not yank the UI away while reading.
  useEffect(() => {
    if (manualView !== null) return;
    if (hasTrendBoard) return;
    if (effectiveTrendBoardStatus !== 'error' && effectiveTrendBoardStatus !== 'ready') return;
    const fallback = availableViews[0];
    if (fallback && fallback !== 'trend_board') {
      setManualView(fallback);
    }
  }, [availableViews, effectiveTrendBoardStatus, hasTrendBoard, manualView]);

  const activeView: LeaderboardViewId = (manualView && availableViews.includes(manualView))
    ? manualView
    : (availableViews[0] ?? 'playable_remix');

  const boardsRef = useRef<HTMLElement>(null);
  const tabRefs = useRef<Partial<Record<LeaderboardViewId, HTMLButtonElement | null>>>({});
  const [guidedTarget, setGuidedTarget] = useState<{ boardId: string; itemKey: string } | null>(null);
  const guideTriggeredRef = useRef(false);
  const guideTimerRef = useRef<number | null>(null);
  const dismissGuide = () => {
    setGuidedTarget(null);
    if (guideTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(guideTimerRef.current);
      guideTimerRef.current = null;
    }
  };

  // The tab mounts this component, so mounting is one tab view.
  useEffect(() => { reportLeaderboardTabShown(); }, []);

  // Spotlight one visible top-three action once scrolled into view (Playable & Opportunities views).
  useEffect(() => {
    const node = boardsRef.current;
    if (!node || guideTriggeredRef.current || activeView === 'trend_board') return;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    if (typeof IntersectionObserver !== 'function') return;

    const observer = new IntersectionObserver(entries => {
      if (guideTriggeredRef.current) return;
      const candidates = entries.filter(entry => entry.isIntersecting && entry.intersectionRatio >= 1);
      if (!candidates.length) return;
      const action = candidates[Math.floor(Math.random() * candidates.length)].target;
      const boardId = action.closest('[data-board]')?.getAttribute('data-board');
      const row = action.closest('.om-game-board-row');
      const itemKey = row?.getAttribute('data-game-id') ?? row?.getAttribute('data-opportunity');
      if (!boardId || !itemKey) return;
      guideTriggeredRef.current = true;
      observer.disconnect();
      setGuidedTarget({ boardId, itemKey });
      guideTimerRef.current = window.setTimeout(() => {
        setGuidedTarget(null);
        guideTimerRef.current = null;
      }, 4800);
    }, { threshold: 1 });
    node.querySelectorAll('.om-game-board-row[data-top] .om-game-board-action').forEach(action => observer.observe(action));
    return () => observer.disconnect();
  }, [activePlayableSort, activeView, onRemix]);

  useEffect(() => () => {
    if (guideTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(guideTimerRef.current);
    }
  }, []);

  // Warm DNS + TLS connections to external H5 hosts before the user clicks a row.
  useEffect(() => {
    for (const game of externalGames ?? []) {
      if (game.external?.embeddable) warmExternalGameOrigins(game.external.url);
    }
  }, [externalGames]);

  const regionOptions = useMemo<SelectOption[]>(() => MARKET_TREND_REGIONS.map(id => ({
    value: id,
    label: t(REGION_LABELS[id]),
    icon: <RemixIcon name="global-line" size={13} />,
  })), [t]);

  if (!hasTrendBoard && !hasPlayable && !hasOpportunities) return null;

  const triggerCreateGuarded = (run: () => void) => {
    if (createPendingRef.current) return;
    createPendingRef.current = true;
    run();
    if (typeof window !== 'undefined') {
      if (createCooldownTimerRef.current !== null) window.clearTimeout(createCooldownTimerRef.current);
      createCooldownTimerRef.current = window.setTimeout(() => {
        createCooldownTimerRef.current = null;
        createPendingRef.current = false;
      }, 700);
    } else {
      createPendingRef.current = false;
    }
  };

  const handleRemix = onRemix
    ? (board: GameLeaderboard, entry: LeaderboardEntry) => {
        dismissGuide();
        if (isExternalEmbedRemixBlocked(entry.game.id)) return;
        if (remixingGameId || remixPendingRef.current) return;
        remixPendingRef.current = true;
        reportLeaderboardRemix(board, entry.rank, entry.game);
        onRemix(entry.game);
        if (typeof window !== 'undefined') {
          if (remixCooldownTimerRef.current !== null) window.clearTimeout(remixCooldownTimerRef.current);
          remixCooldownTimerRef.current = window.setTimeout(() => {
            remixCooldownTimerRef.current = null;
            remixPendingRef.current = false;
          }, 700);
        } else {
          remixPendingRef.current = false;
        }
      }
    : undefined;

  const handleSelectOpportunity = (entry: OpportunityEntry) => {
    dismissGuide();
    const descriptor = MECHANIC_DESCRIPTORS[entry.mechanicId];
    if (!descriptor) return;
    const title = t(descriptor.title);
    if (onCreateFromTrend) {
      triggerCreateGuarded(() => {
        reportLeaderboardOpportunityClick(entry.mechanicId, entry.rank);
        onCreateFromTrend({
          mechanicId: entry.mechanicId,
          title,
          gameGenre: entry.gameGenre,
          orientation: entry.orientation,
          prompt: opportunityPromptForLocale(entry.mechanicId, locale, entry.seoKeywords),
          seoKeywords: entry.seoKeywords,
        });
      });
      return;
    }
    const fallbackTemplate = fallbackTemplateFor(entry);
    if (!fallbackTemplate) return;
    reportLeaderboardClick(opportunityBoard, entry.rank, fallbackTemplate);
    onOpen(fallbackTemplate, { id: opportunityBoard.id, data: opportunityBoard.data });
  };

  const primaryTabs: Array<{
    id: LeaderboardViewId;
    label: string;
    icon: string;
    visible: boolean;
  }> = [
    {
      id: 'trend_board',
      label: t('Market pulse'),
      icon: 'fire-line',
      visible: hasTrendBoard || activeView === 'trend_board',
    },
    {
      id: 'playable_remix',
      label: t('Playable & Remix'),
      icon: 'gamepad-line',
      visible: hasPlayable,
    },
    {
      id: 'opportunities',
      label: t('Blue-ocean opportunities'),
      icon: 'flashlight-line',
      visible: hasOpportunities,
    },
  ];

  const visibleTabs = primaryTabs.filter(tab => tab.visible);

  const handleSelectTab = (tabId: LeaderboardViewId) => {
    dismissGuide();
    setManualView(tabId);
    if (tabId === 'trend_board') {
      reportLeaderboardChipClick({ id: 'trend_board', data: 'live' });
    } else if (tabId === 'playable_remix' && activePlayableBoard) {
      reportLeaderboardChipClick(activePlayableBoard);
    } else if (tabId === 'opportunities') {
      reportLeaderboardChipClick(opportunityBoard);
    }
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (visibleTabs.length < 2) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % visibleTabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = visibleTabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = visibleTabs[nextIndex];
    if (!nextTab) return;
    handleSelectTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  return (
    <section ref={boardsRef} className="om-game-boards" aria-label={t('Leaderboards')}>
      <div className="om-game-boards-toolbar">
        <div className="om-game-boards-tabs om-game-category-tabs" role="tablist" aria-label={t('Leaderboards')}>
          {visibleTabs.map((tab, index) => (
            <Button
              key={tab.id}
              ref={node => { tabRefs.current[tab.id] = node; }}
              id={`om-game-boards-tab-${tab.id}`}
              variant="plain"
              type="button"
              role="tab"
              tabIndex={activeView === tab.id ? 0 : -1}
              aria-selected={activeView === tab.id}
              aria-controls={`om-game-boards-panel-${tab.id}`}
              data-active={activeView === tab.id || undefined}
              data-view-tab={tab.id}
              className="om-sa-showcase-tab om-game-boards-view-tab"
              onClick={() => handleSelectTab(tab.id)}
              onKeyDown={event => handleTabKeyDown(event, index)}
            >
              <RemixIcon name={tab.icon} size={14} />
              <span>{tab.label}</span>
            </Button>
          ))}
        </div>
        <div className="om-game-boards-region">
          <Select
            label={t('Trend region')}
            value={region}
            options={regionOptions}
            className="om-game-region-select"
            onCommit={next => {
              dismissGuide();
              const nextRegion = next as MarketTrendRegion;
              setManualRegion(nextRegion);
              reportLeaderboardRegionChange(nextRegion);
            }}
          />
        </div>
      </div>

      {activeView === 'trend_board' && (
        <div
          id="om-game-boards-panel-trend_board"
          role="tabpanel"
          aria-labelledby="om-game-boards-tab-trend_board"
        >
          <MarketTrendBoardSection
            catalog={resolvedTrendBoard.catalog}
            status={effectiveTrendBoardStatus}
            games={games}
            externalGames={externalGames}
            trendsSnapshot={activeTrendsSnapshot}
            getTitle={getTitle}
            remixingGameId={remixingGameId}
            showEmptyFallback
            region={trendBoardRegion}
            onResetRegion={() => {
              setManualRegion('global');
              reportLeaderboardRegionChange('global');
            }}
            onOpenGame={(game, rank) => {
              dismissGuide();
              reportLeaderboardClick({ id: 'trend_board', data: 'live' }, rank, game);
              onOpen(game, { id: 'trend_board', data: 'live' });
            }}
            onRemixGame={onRemix
              ? (game, rank) => {
                  dismissGuide();
                  if (isExternalEmbedRemixBlocked(game.id)) return;
                  if (remixingGameId || remixPendingRef.current) return;
                  remixPendingRef.current = true;
                  reportLeaderboardRemix({ id: 'trend_board', data: 'live' }, rank, game);
                  onRemix(game);
                  if (typeof window !== 'undefined') {
                    if (remixCooldownTimerRef.current !== null) window.clearTimeout(remixCooldownTimerRef.current);
                    remixCooldownTimerRef.current = window.setTimeout(() => {
                      remixCooldownTimerRef.current = null;
                      remixPendingRef.current = false;
                    }, 700);
                  } else {
                    remixPendingRef.current = false;
                  }
                }
              : undefined}
            onCreate={onCreateFromTrend
              ? (opportunity, rank) => {
                  dismissGuide();
                  triggerCreateGuarded(() => {
                    reportTrendBoardCreateClick(opportunity.mechanicId, rank);
                    onCreateFromTrend(opportunity);
                  });
                }
              : undefined}
          />
        </div>
      )}

      {activeView === 'playable_remix' && activePlayableBoard && (
        <div
          id="om-game-boards-panel-playable_remix"
          role="tabpanel"
          aria-labelledby="om-game-boards-tab-playable_remix"
        >
          <PlayableBoardPanel
            board={activePlayableBoard}
            title={t('Playable & Remix')}
            getTitle={getTitle}
            remixingGameId={remixingGameId}
            guidedItemKey={guidedTarget?.boardId === activePlayableBoard.id ? guidedTarget.itemKey : null}
            controls={
              <div className="om-game-board-subtabs" role="group" aria-label={t('Sort playable games')}>
                {availablePlayableSorts.map(sortId => (
                  <Button
                    key={sortId}
                    variant="plain"
                    type="button"
                    className="om-game-boards-subchip"
                    data-playable-sort={sortId}
                    aria-pressed={activePlayableSort === sortId}
                    onClick={() => {
                      dismissGuide();
                      setPlayableSort(sortId);
                      const nextBoard = boardsById.get(sortId);
                      if (nextBoard) reportLeaderboardChipClick(nextBoard);
                    }}
                  >
                    {t(PLAYABLE_BOARD_META[sortId].label)}
                  </Button>
                ))}
              </div>
            }
            onOpen={entry => {
              dismissGuide();
              reportLeaderboardClick(activePlayableBoard, entry.rank, entry.game);
              onOpen(entry.game, { id: activePlayableBoard.id, data: activePlayableBoard.data });
            }}
            onRemix={handleRemix ? entry => handleRemix(activePlayableBoard, entry) : undefined}
          />
        </div>
      )}

      {activeView === 'opportunities' && hasOpportunities && (
        <div
          id="om-game-boards-panel-opportunities"
          role="tabpanel"
          aria-labelledby="om-game-boards-tab-opportunities"
        >
          <OpportunityPanel
            board={opportunityBoard}
            createsOriginal={Boolean(onCreateFromTrend)}
            guidedItemKey={guidedTarget?.boardId === opportunityBoard.id ? guidedTarget.itemKey : null}
            getTitle={getTitle}
            fallbackTemplateFor={fallbackTemplateFor}
            onOpenTemplate={(template, rank) => {
              dismissGuide();
              reportLeaderboardClick(opportunityBoard, rank, template);
              onOpen(template, { id: opportunityBoard.id, data: opportunityBoard.data });
            }}
            onCreate={handleSelectOpportunity}
          />
        </div>
      )}
    </section>
  );
}

function PointingHandCue() {
  return (
    <span className="om-game-board-guide-hand" aria-hidden="true">
      <img src={guideHandUrl} alt="" width={31} height={40} decoding="async" />
    </span>
  );
}

function PlayableBoardPanel({
  board,
  title,
  getTitle,
  remixingGameId,
  guidedItemKey,
  controls,
  onOpen,
  onRemix,
}: {
  board: GameLeaderboard;
  title: string;
  getTitle: (game: GameCard) => string;
  remixingGameId: string | null;
  guidedItemKey: string | null;
  controls?: ReactNode;
  onOpen: (entry: LeaderboardEntry) => void;
  onRemix?: (entry: LeaderboardEntry) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  // Exposure uses the shared rule: header at least half visible for one unbroken second, once per board per visit.
  useCardImpressions(ref, board.id, true, board.data, () => { reportLeaderboardShown(board); return true; }, 'data-leaderboard-id');

  return (
    <section className="om-game-board" data-board={board.id} data-data={board.data} aria-label={title}>
      <header ref={ref} className="om-game-board-header" data-leaderboard-id={board.id}>
        <div className="om-game-board-heading">
          <h3>
            <RemixIcon name="gamepad-line" size={16} />
            <span>{title}</span>
          </h3>
        </div>
        {controls}
      </header>
      <ol className="om-game-board-list">
        {board.entries.map(entry => (
          <li key={entry.game.id}>
            <LeaderboardRow
              entry={entry}
              title={getTitle(entry.game)}
              remixing={remixingGameId === entry.game.id}
              remixBusy={Boolean(remixingGameId)}
              guided={guidedItemKey === entry.game.id}
              onOpen={() => onOpen(entry)}
              onRemix={onRemix ? () => onRemix(entry) : undefined}
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

function LeaderboardRow({
  entry,
  title,
  remixing,
  remixBusy,
  guided,
  onOpen,
  onRemix,
}: {
  entry: LeaderboardEntry;
  title: string;
  remixing: boolean;
  remixBusy: boolean;
  guided: boolean;
  onOpen: () => void;
  onRemix?: () => void;
}) {
  const { t, locale } = useI18n();
  const externalMeta = getExternalPlayableMetaById(entry.game.id);
  const isExternal = Boolean(externalMeta || entry.game.external);
  const genreCover = genreCovers[entry.game.genre];
  const fallbackCover = isExternal ? null : genreCover;
  const resolvedCover = isExternal && entry.game.cover === genreCover ? null : coverUrl(entry.game);
  const directRemoteCover =
    externalMeta && isAllowedExternalCoverUrl(externalMeta.coverUrl, externalMeta.provider)
      ? externalMeta.coverUrl
      : resolvedCover && /^https:\/\//i.test(resolvedCover)
        ? resolvedCover
        : null;
  const coverKey = directRemoteCover ?? resolvedCover;
  const { directDegraded, proxyDegraded } = useExternalCoverOriginHealth(directRemoteCover);
  const proxyCover =
    externalMeta && isAllowedExternalCoverUrl(externalMeta.coverUrl, externalMeta.provider)
      ? externalCoverProxyUrl(entry.game.id)
      : null;
  const coverCandidates = useMemo(() => {
    const list: string[] = [];
    if (directRemoteCover && !directDegraded) list.push(directRemoteCover);
    if (proxyCover && !proxyDegraded) list.push(proxyCover);
    if (!directRemoteCover && !proxyCover && resolvedCover) list.push(resolvedCover);
    if (fallbackCover && !list.includes(fallbackCover)) list.push(fallbackCover);
    return list;
  }, [directDegraded, directRemoteCover, fallbackCover, proxyCover, proxyDegraded, resolvedCover]);
  const [coverFailures, setCoverFailures] = useState<{ key: string | null; failed: string[] }>({
    key: coverKey,
    failed: [],
  });
  const failedCovers = coverFailures.key === coverKey ? coverFailures.failed : [];
  const cover = coverCandidates.find(candidate => !failedCovers.includes(candidate)) ?? null;
  const isRemoteCover = Boolean(cover && directRemoteCover && cover === directRemoteCover);
  const isProxyCover = Boolean(cover && proxyCover && cover === proxyCover);
  const eagerThumb = entry.rank <= 6;
  const highPriorityThumb = entry.rank <= 3;
  const metric = formatMetric(entry.metric, locale, t, entry.trendMeta);
  const remixBlocked = isExternalEmbedRemixBlocked(entry.game.id);
  const subtitle = entry.trendMeta
    ? t(genreLabels[entry.game.genre] ?? entry.game.genre)
    : externalMeta
      ? externalMeta.providerLabel
      : leaderboardAuthor(entry.game).handle;
  const warmExternalOrigin = () => {
    if (entry.game.external?.embeddable) warmExternalGameOrigins(entry.game.external.url);
  };

  return (
    <div
      className="om-game-board-row"
      data-top={entry.rank <= 3 || undefined}
      data-guided-row={guided || undefined}
      data-game-id={entry.game.id}
      data-provider={externalMeta?.provider}
      onPointerEnter={warmExternalOrigin}
    >
      <Button
        variant="plain"
        type="button"
        className="om-game-board-main"
        aria-label={`${t('Rank {rank}', { rank: entry.rank })} · ${t('Play {title}', { title })} · ${metric}`}
        onFocus={warmExternalOrigin}
        onClick={onOpen}
      >
        <span className="om-game-board-rank" data-rank={entry.rank} aria-hidden="true">{entry.rank}</span>
        <span className="om-game-board-thumb" aria-hidden="true">
          {cover ? (
            <img
              src={cover}
              alt=""
              width={48}
              height={48}
              loading={eagerThumb ? 'eager' : 'lazy'}
              fetchPriority={highPriorityThumb ? 'high' : undefined}
              decoding="async"
              referrerPolicy={isRemoteCover ? 'no-referrer' : undefined}
              onLoad={() => {
                if (isRemoteCover) reportExternalCoverOriginSuccess(directRemoteCover, 'direct');
                else if (isProxyCover) reportExternalCoverOriginSuccess(directRemoteCover, 'proxy');
              }}
              onError={() => {
                if (isRemoteCover) reportExternalCoverOriginFailure(directRemoteCover, 'direct');
                else if (isProxyCover) reportExternalCoverOriginFailure(directRemoteCover, 'proxy');
                if (cover) {
                  setCoverFailures(prev => {
                    const base = prev.key === coverKey ? prev.failed : [];
                    return base.includes(cover) ? prev : { key: coverKey, failed: [...base, cover] };
                  });
                }
              }}
            />
          ) : isExternal ? <span className="om-game-board-thumb-placeholder" /> : null}
        </span>
        <span className="om-game-board-name">
          <strong>{title}</strong>
          <span className="om-game-board-meta" aria-hidden="true">
            <span className="om-game-board-metric" title={metric}>{metric}</span>
            <span title={subtitle}>{subtitle}</span>
          </span>
        </span>
      </Button>
      {remixBlocked ? (
        <span className="om-game-board-action-wrap">
          <Button
            variant="plain"
            type="button"
            className="om-game-board-action"
            data-action="play"
            data-guided={guided || undefined}
            title={t('Play {title}', { title })}
            aria-label={t('Play {title}', { title })}
            onClick={onOpen}
          >
            <span>{t('Play', {}, 'game')}</span>
          </Button>
          {guided && <PointingHandCue />}
        </span>
      ) : onRemix && !entry.game.multiplayer && (
        <span className="om-game-board-action-wrap">
          <Button
            variant="plain"
            type="button"
            className="om-game-board-action"
            data-action="remix"
            data-composer-source
            aria-busy={remixing || undefined}
            data-guided={guided || undefined}
            disabled={remixBusy}
            title={`${t('Remix')}: ${title}`}
            aria-label={`${t('Remix')}: ${title}`}
            onClick={onRemix}
          >
            <span>{t('Remix')}</span>
          </Button>
          {guided && <PointingHandCue />}
        </span>
      )}
    </div>
  );
}

function OpportunityPanel({
  board,
  createsOriginal,
  guidedItemKey,
  getTitle,
  fallbackTemplateFor,
  onOpenTemplate,
  onCreate,
}: {
  board: OpportunityLeaderboard;
  createsOriginal: boolean;
  guidedItemKey: string | null;
  getTitle: (game: GameCard) => string;
  fallbackTemplateFor: (entry: OpportunityEntry) => GameCard | null;
  onOpenTemplate: (template: GameCard, rank: number) => void;
  onCreate: (entry: OpportunityEntry) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLElement>(null);
  useCardImpressions(ref, board.id, true, board.data, () => { reportLeaderboardShown(board); return true; }, 'data-leaderboard-id');

  return (
    <section className="om-game-board" data-board={board.id} data-data={board.data} aria-label={t('Blue-ocean opportunities')}>
      <header ref={ref} className="om-game-board-header" data-leaderboard-id={board.id}>
        <div className="om-game-board-heading">
          <h3>
            <RemixIcon name="flashlight-line" size={16} />
            <span>{t('Blue-ocean opportunities')}</span>
          </h3>
        </div>
      </header>
      <ol className="om-game-board-list">
        {board.entries.map(entry => {
          const descriptor = MECHANIC_DESCRIPTORS[entry.mechanicId];
          if (!descriptor) return null;
          const title = t(descriptor.title);
          const cover = descriptor.coverKind.kind === 'genre'
            ? genreCovers[descriptor.coverKind.key]
            : settingCovers[descriptor.coverKind.key];
          const keywords = entry.seoKeywords.slice(0, 2).join(' · ')
            || t(genreLabels[entry.gameGenre] ?? entry.gameGenre);
          const ctaLabel = createsOriginal ? t('Create a game') : t('Play', {}, 'game');
          const exampleTemplate = createsOriginal ? fallbackTemplateFor(entry) : null;
          return (
            <li key={entry.mechanicId}>
              <div
                className="om-game-board-row"
                data-top={entry.rank <= 3 || undefined}
                data-guided-row={guidedItemKey === entry.mechanicId || undefined}
                data-opportunity={entry.mechanicId}
              >
                <Button
                  variant="plain"
                  type="button"
                  className="om-game-board-main"
                  aria-label={`${t('Rank {rank}', { rank: entry.rank })} · ${title}`}
                  onClick={() => onCreate(entry)}
                >
                  <span className="om-game-board-rank" data-rank={entry.rank} aria-hidden="true">{entry.rank}</span>
                  <span className="om-game-board-thumb" aria-hidden="true">
                    {cover && <img src={cover} alt="" width={48} height={48} loading={entry.rank <= 6 ? 'eager' : 'lazy'} decoding="async" />}
                  </span>
                  <span className="om-game-board-name">
                    <span className="om-game-opp-title-line">
                      <strong>{title}</strong>
                      <span className="om-game-opp-badge" data-crowding={entry.crowdingLevel}>
                        {entry.crowdingLevel === 'balanced'
                          ? t('Balanced', {}, 'game-opportunity')
                          : t(CROWDING_LABELS[entry.crowdingLevel])}
                      </span>
                    </span>
                    <span className="om-game-board-meta" aria-hidden="true">
                      <span title={keywords}>{keywords}</span>
                    </span>
                  </span>
                </Button>
                <span className="om-game-board-action-wrap">
                  {exampleTemplate && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-game-board-secondary-action"
                      title={t('Play {title}', { title: getTitle(exampleTemplate) })}
                      aria-label={t('Play {title}', { title: getTitle(exampleTemplate) })}
                      onClick={() => onOpenTemplate(exampleTemplate, entry.rank)}
                    >
                      <RemixIcon name="play-fill" size={12} />
                      <span>{t('Try example')}</span>
                    </Button>
                  )}
                  <Button
                    variant="plain"
                    type="button"
                    className="om-game-board-action"
                    data-action={createsOriginal ? 'create' : 'play'}
                    data-guided={guidedItemKey === entry.mechanicId || undefined}
                    title={`${ctaLabel}: ${title}`}
                    aria-label={`${ctaLabel}: ${title}`}
                    onClick={() => onCreate(entry)}
                  >
                    <span>{ctaLabel}</span>
                  </Button>
                  {guidedItemKey === entry.mechanicId && <PointingHandCue />}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function formatMetric(
  metric: LeaderboardEntry['metric'],
  locale: string,
  t: (key: string, values?: Record<string, string | number>) => string,
  trendMeta?: LeaderboardEntry['trendMeta'],
) {
  switch (metric.unit) {
    case 'h5_source': return t(genreLabels[metric.value as keyof typeof genreLabels] ?? String(metric.value));
    case 'trend_heat':
      return trendMeta
        ? t(MECHANIC_DESCRIPTORS[trendMeta.mechanicId]?.title ?? trendMeta.mechanicId)
        : t('Trending');
    case 'opportunity_gap': return t('Opportunity {value}', { value: metric.value });
    case 'genre': return t('Portrait · {genre}', { genre: t(genreLabels[metric.value as keyof typeof genreLabels] ?? String(metric.value)) });
    case 'date': {
      const date = new Date(String(metric.value));
      const label = Number.isNaN(date.getTime()) ? String(metric.value)
        : new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
      return t('Added {date}', { date: label });
    }
    case 'views': return t('{value} views', { value: formatPlays(Number(metric.value), locale) });
    case 'chart_rank': return t('Chart #{value}', { value: metric.value });
    case 'remixers': return t('{value} remixers', { value: formatPlays(Number(metric.value), locale) });
    case 'remixes': return t('{value} remixes', { value: formatPlays(Number(metric.value), locale) });
  }
}
