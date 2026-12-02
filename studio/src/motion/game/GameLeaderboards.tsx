import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameCard, GameGenre } from '../../../../shared/game-contract';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useCardImpressions } from '../useTemplateImpressions';
import {
  getExternalPlayableMetaById,
  isExternalEmbedRemixBlocked,
  warmExternalGameOrigins,
} from './externalPlayableGames';
import { coverUrl, formatPlays, genreCovers, genreLabels, settingCovers } from './gameCatalog';
import {
  buildGameLeaderboards,
  buildOpportunityBoard,
  leaderboardAuthor,
  type GameLeaderboard,
  type LeaderboardEntry,
  type LeaderboardId,
  type OpportunityEntry,
  type OpportunityLeaderboard,
} from './gameLeaderboardData';
import {
  bundledMarketTrendsSnapshot,
  defaultTrendRegionForLocale,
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
} from './gameTracking';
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

const boardCopy: Record<LeaderboardId, { title: string; formula: string; icon: string }> = {
  h5_playable: {
    title: 'Global H5 playable',
    formula: 'Curated playable H5 games — click to play instantly',
    icon: 'gamepad-line',
  },
  market_trends: {
    title: 'Regional gameplay trends',
    formula: 'OpenGame playable templates ranked by desensitized multi-platform gameplay heat (zero third-party IP)',
    icon: 'bar-chart-box-line',
  },
  opportunities: {
    title: 'Blue-ocean opportunities',
    formula: 'High-demand mechanics with low template supply — start an original game with one click',
    icon: 'flashlight-line',
  },
  monetize: {
    title: 'WeChat Mini Game earners',
    formula: 'Portrait money-making templates suited to WeChat Mini Games, in recommended order',
    icon: 'gamepad-line',
  },
  new: { title: 'New games', formula: 'Most recently added first', icon: 'time-line' },
  social: { title: 'Viral on social', formula: "Views on the creator's original X post (2026-11-20)", icon: 'share-forward-line' },
  origin_earn: { title: 'Original hits', formula: 'Public chart position of the original game, not earnings on OpenGame', icon: 'bar-chart-box-line' },
  hot: { title: 'Trending', formula: 'People who remixed it in the last 7 days', icon: 'fire-line' },
  remix: { title: 'Most remixed', formula: 'Published remixes in the last 7 days', icon: 'file-copy-line' },
};

/** Boards shown on the Leaderboards tab, in display order; every board uses live or curated data. */
const firstReleaseBoards: LeaderboardId[] = ['h5_playable', 'market_trends', 'opportunities', 'monetize', 'social', 'new'];

/**
 * The Leaderboards tab of Discover templates:
 * 1. Board jump chips paired with a regional trend selector.
 * 2. Side-by-side ranked columns where every item is either a verified playable single game
 *    (embedded external H5 or OpenGame original template) or a blue-ocean original game brief.
 */
export function GameLeaderboards({
  games,
  externalGames,
  getTitle,
  onOpen,
  onRemix,
  remixingGameId = null,
  onCreateFromTrend,
  trendsSnapshot = bundledMarketTrendsSnapshot,
}: {
  games: GameCard[];
  externalGames?: GameCard[];
  getTitle: (game: GameCard) => string;
  onOpen: (game: GameCard) => void;
  onRemix?: (game: GameCard) => void;
  remixingGameId?: string | null;
  onCreateFromTrend?: (opportunity: OpportunitySelection) => void;
  trendsSnapshot?: MarketTrendsSnapshot;
}) {
  const { t, locale } = useI18n();
  const [manualRegion, setManualRegion] = useState<MarketTrendRegion | null>(null);
  const region = manualRegion ?? defaultTrendRegionForLocale(locale);
  const remixPendingRef = useRef(false);
  const remixCooldownTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!remixingGameId && remixCooldownTimerRef.current === null) {
      remixPendingRef.current = false;
    }
  }, [remixingGameId]);
  useEffect(() => () => {
    if (remixCooldownTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(remixCooldownTimerRef.current);
      remixCooldownTimerRef.current = null;
    }
  }, []);

  const gameBoards = useMemo(
    () => buildGameLeaderboards(games, { region, snapshot: trendsSnapshot, externalGames }),
    [externalGames, games, region, trendsSnapshot],
  );
  const rawOpportunityBoard = useMemo(
    () => buildOpportunityBoard(region, trendsSnapshot),
    [region, trendsSnapshot],
  );
  const fallbackTemplateFor = useMemo(() => {
    const byId = new Map(games.map(game => [game.id, game]));
    return (entry: OpportunityEntry) => entry.recommendedTemplateIds.map(id => byId.get(id)).find((game): game is GameCard => Boolean(game)) ?? null;
  }, [games]);
  const opportunityBoard = useMemo<OpportunityLeaderboard>(() => {
    if (onCreateFromTrend) return rawOpportunityBoard;
    const actionable = rawOpportunityBoard.entries
      .filter(entry => Boolean(fallbackTemplateFor(entry)))
      .map((entry, index) => ({ ...entry, rank: index + 1 }));
    return { ...rawOpportunityBoard, entries: actionable };
  }, [fallbackTemplateFor, onCreateFromTrend, rawOpportunityBoard]);

  const visibleBoards = useMemo(() => {
    const byId = new Map<LeaderboardId, GameLeaderboard | OpportunityLeaderboard>();
    for (const board of gameBoards) {
      if (board.entries.length > 0) byId.set(board.id, board);
    }
    if (opportunityBoard.entries.length > 0) byId.set('opportunities', opportunityBoard);
    return firstReleaseBoards
      .map(id => byId.get(id))
      .filter((board): board is GameLeaderboard | OpportunityLeaderboard => Boolean(board));
  }, [gameBoards, opportunityBoard]);

  const regionOptions = useMemo<SelectOption[]>(() => MARKET_TREND_REGIONS.map(id => {
    const count = trendsSnapshot.regionSamples?.[id] ?? 0;
    return {
      value: id,
      label: count > 0
        ? `${t(REGION_LABELS[id])} (${formatPlays(count, locale)})`
        : t(REGION_LABELS[id]),
      icon: <RemixIcon name="global-line" size={13} />,
    };
  }), [locale, t, trendsSnapshot.regionSamples]);

  const boardsRef = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<LeaderboardId | null>(null);
  const [guidedTarget, setGuidedTarget] = useState<{ boardId: LeaderboardId; itemKey: string } | null>(null);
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

  // Once the user scrolls the leaderboards into view, randomly spotlight one top-3 CTA button
  // inside a currently visible column with a brief pointing-hand nudge animation.
  useEffect(() => {
    const node = boardsRef.current;
    if (!node || !visibleBoards.length || guideTriggeredRef.current) return;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    if (typeof IntersectionObserver !== 'function') return;

    const triggerRandomGuide = () => {
      if (guideTriggeredRef.current) return;
      const containerWidth = scroller.current?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0);
      const isNarrow = containerWidth > 0 && containerWidth < 720;
      const activeBoardId = current && visibleBoards.some(b => b.id === current) ? current : visibleBoards[0].id;
      const candidateBoards = isNarrow
        ? visibleBoards.filter(b => b.id === activeBoardId)
        : visibleBoards.slice(0, 3);
      const pools = candidateBoards
        .map(board => {
          const topKeys: string[] = board.id === 'opportunities'
            ? (board as OpportunityLeaderboard).entries.slice(0, 3).map(e => e.mechanicId)
            : (board as GameLeaderboard).entries
                .slice(0, 3)
                .filter(e => isExternalEmbedRemixBlocked(e.game.id) || (Boolean(onRemix) && !e.game.multiplayer))
                .map(e => e.game.id);
          return { boardId: board.id, topKeys };
        })
        .filter(pool => pool.topKeys.length > 0);
      if (!pools.length) return;
      guideTriggeredRef.current = true;
      const chosenBoard = pools[Math.floor(Math.random() * pools.length)];
      const chosenKey = chosenBoard.topKeys[Math.floor(Math.random() * chosenBoard.topKeys.length)];
      setGuidedTarget({ boardId: chosenBoard.boardId, itemKey: chosenKey });
      if (typeof window !== 'undefined') {
        guideTimerRef.current = window.setTimeout(() => {
          setGuidedTarget(null);
          guideTimerRef.current = null;
        }, 4800);
      }
    };

    const observer = new IntersectionObserver(entries => {
      const hit = entries.some(entry => entry.isIntersecting && (entry.intersectionRatio === 0 || entry.intersectionRatio >= 0.2));
      if (hit) {
        triggerRandomGuide();
        observer.disconnect();
      }
    }, { threshold: [0.2] });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [current, onRemix, visibleBoards]);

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

  // Chips jump to a board; on narrow screens only one board is visible at a time.
  const jump = (id: LeaderboardId) => {
    setCurrent(id);
    const node = scroller.current?.querySelector<HTMLElement>(`[data-board="${id}"]`);
    if (node && scroller.current) scroller.current.scrollTo({ left: node.offsetLeft - scroller.current.offsetLeft, behavior: 'smooth' });
  };

  const handleSelectOpportunity = (entry: OpportunityEntry) => {
    const descriptor = MECHANIC_DESCRIPTORS[entry.mechanicId];
    if (!descriptor) return;
    const title = t(descriptor.title);
    if (onCreateFromTrend) {
      reportLeaderboardOpportunityClick(entry.mechanicId, entry.rank);
      onCreateFromTrend({
        mechanicId: entry.mechanicId,
        title,
        gameGenre: entry.gameGenre,
        orientation: entry.orientation,
        prompt: opportunityPromptForLocale(entry.mechanicId, locale, entry.seoKeywords),
        seoKeywords: entry.seoKeywords,
      });
      return;
    }
    const fallbackTemplate = fallbackTemplateFor(entry);
    if (!fallbackTemplate) return;
    reportLeaderboardClick(opportunityBoard, entry.rank, fallbackTemplate);
    onOpen(fallbackTemplate);
  };

  if (!visibleBoards.length) return null;
  const active = current && visibleBoards.some(board => board.id === current) ? current : visibleBoards[0].id;

  return <section ref={boardsRef} className="om-game-boards" aria-label={t('Leaderboards')}>
    <div className="om-game-boards-toolbar">
      <div className="om-game-boards-chips" role="group" aria-label={t('Leaderboards')}>
        {visibleBoards.map(board => (
          <Button
            key={board.id}
            variant="plain"
            type="button"
            className="om-game-boards-chip"
            aria-pressed={active === board.id}
            onClick={() => {
              dismissGuide();
              reportLeaderboardChipClick(board);
              jump(board.id);
            }}
          >
            {t(boardCopy[board.id].title)}
          </Button>
        ))}
      </div>
      <div className="om-game-boards-region">
        <Select
          label={t('Trend region')}
          value={region}
          options={regionOptions}
          className="om-game-region-select"
          onCommit={(next) => {
            dismissGuide();
            const nextRegion = next as MarketTrendRegion;
            setManualRegion(nextRegion);
            reportLeaderboardRegionChange(nextRegion);
          }}
        />
      </div>
    </div>

    <div ref={scroller} className="om-game-boards-scroll">
      {visibleBoards.map(board => (
        board.id === 'opportunities'
          ? <OpportunityColumn
              key={board.id}
              board={board as OpportunityLeaderboard}
              createsOriginal={Boolean(onCreateFromTrend)}
              guidedItemKey={guidedTarget?.boardId === board.id ? guidedTarget.itemKey : null}
              onCreate={entry => {
                dismissGuide();
                handleSelectOpportunity(entry);
              }}
            />
          : <LeaderboardColumn
              key={board.id}
              board={board as GameLeaderboard}
              getTitle={getTitle}
              remixingGameId={remixingGameId}
              guidedItemKey={guidedTarget?.boardId === board.id ? guidedTarget.itemKey : null}
              onOpen={(entry) => {
                dismissGuide();
                reportLeaderboardClick(board, entry.rank, entry.game);
                onOpen(entry.game);
              }}
              onRemix={onRemix
                ? (entry) => {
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
                : undefined}
            />
      ))}
    </div>
  </section>;
}

function PointingHandCue() {
  return (
    <span className="om-game-board-guide-hand" aria-hidden="true">
      <img src={guideHandUrl} alt="" width={31} height={40} decoding="async" />
    </span>
  );
}

function LeaderboardColumn({
  board,
  getTitle,
  remixingGameId,
  guidedItemKey,
  onOpen,
  onRemix,
}: {
  board: GameLeaderboard;
  getTitle: (game: GameCard) => string;
  remixingGameId: string | null;
  guidedItemKey: string | null;
  onOpen: (entry: LeaderboardEntry) => void;
  onRemix?: (entry: LeaderboardEntry) => void;
}) {
  const { t } = useI18n();
  const copy = boardCopy[board.id];
  const ref = useRef<HTMLElement>(null);
  // Exposure uses the shared rule: the board header at least half visible, in a visible tab and not under a modal, for
  // one unbroken second; once per board per visit. A whole board is taller than short windows, so its header stands in.
  useCardImpressions(ref, board.id, true, board.data, () => { reportLeaderboardShown(board); return true; }, 'data-leaderboard-id');
  return <section className="om-game-board" data-board={board.id} data-data={board.data} aria-label={t(copy.title)}>
    <header ref={ref} className="om-game-board-header" data-leaderboard-id={board.id}>
      <h3><RemixIcon name="sparkling-line" size={14} />{t(copy.title)}<RemixIcon name="sparkling-line" size={14} /></h3>
    </header>
    <ol className="om-game-board-list">
      {board.entries.map(entry => <li key={entry.game.id}>
        <LeaderboardRow
          entry={entry}
          title={getTitle(entry.game)}
          remixing={remixingGameId === entry.game.id}
          remixBusy={Boolean(remixingGameId)}
          guided={guidedItemKey === entry.game.id}
          onOpen={() => onOpen(entry)}
          onRemix={onRemix ? () => onRemix(entry) : undefined}
        />
      </li>)}
    </ol>
    <p className="om-game-board-formula">{t(copy.formula)}</p>
  </section>;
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
  const fallbackCover = genreCovers[entry.game.genre];
  const resolvedCover = coverUrl(entry.game) ?? fallbackCover;
  const [coverFailed, setCoverFailed] = useState(false);
  useEffect(() => {
    setCoverFailed(false);
  }, [resolvedCover]);
  const cover = coverFailed ? fallbackCover : resolvedCover;
  const metric = formatMetric(entry.metric, locale, t, entry.trendMeta);
  const externalMeta = getExternalPlayableMetaById(entry.game.id);
  const remixBlocked = isExternalEmbedRemixBlocked(entry.game.id);
  const subtitle = entry.trendMeta
    ? `${t(MECHANIC_DESCRIPTORS[entry.trendMeta.mechanicId]?.title ?? entry.trendMeta.mechanicId)} · ${t('{value} chart hits', { value: entry.trendMeta.marketHits })}`
    : externalMeta
      ? externalMeta.providerLabel
      : leaderboardAuthor(entry.game).handle;
  const warmExternalOrigin = () => {
    if (entry.game.external?.embeddable) warmExternalGameOrigins(entry.game.external.url);
  };

  return <div
    className="om-game-board-row"
    data-top={entry.rank <= 3 || undefined}
    data-guided-row={guided || undefined}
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
      <span className="om-game-board-rank" aria-hidden="true">{entry.rank}</span>
      <span className="om-game-board-thumb" aria-hidden="true">
        {cover && (
          <img
            src={cover}
            alt=""
            loading={entry.rank <= 6 ? 'eager' : 'lazy'}
            decoding="async"
            onError={() => {
              if (!coverFailed && fallbackCover && cover !== fallbackCover) setCoverFailed(true);
            }}
          />
        )}
        <span className="om-game-board-thumb-badge" data-kind="game">
          <RemixIcon name="gamepad-line" size={11} />
        </span>
      </span>
      <span className="om-game-board-name">
        <strong>{title}</strong>
        <span className="om-game-board-metric" aria-hidden="true">{metric}</span>
        <span className="om-game-board-author" aria-hidden="true">{subtitle}</span>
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
          <RemixIcon name="play-fill" size={12} />
          <span>{t('Play now')}</span>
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
          data-busy={remixing || undefined}
          data-guided={guided || undefined}
          disabled={remixBusy}
          title={`${t('Remix')}: ${title}`}
          aria-label={`${t('Remix')}: ${title}`}
          onClick={onRemix}
        >
          <RemixIcon name={remixing ? 'loader-4-line' : 'sparkling-line'} size={12} />
          <span>{t('Remix')}</span>
        </Button>
        {guided && <PointingHandCue />}
      </span>
    )}
  </div>;
}

function OpportunityColumn({
  board,
  createsOriginal,
  guidedItemKey,
  onCreate,
}: {
  board: OpportunityLeaderboard;
  createsOriginal: boolean;
  guidedItemKey: string | null;
  onCreate: (entry: OpportunityEntry) => void;
}) {
  const { t } = useI18n();
  const copy = boardCopy.opportunities;
  const ref = useRef<HTMLElement>(null);
  useCardImpressions(ref, board.id, true, board.data, () => { reportLeaderboardShown(board); return true; }, 'data-leaderboard-id');

  return <section className="om-game-board" data-board={board.id} data-data={board.data} aria-label={t(copy.title)}>
    <header ref={ref} className="om-game-board-header" data-leaderboard-id={board.id}>
      <h3><RemixIcon name="flashlight-line" size={14} />{t(copy.title)}<RemixIcon name="flashlight-line" size={14} /></h3>
    </header>
    <ol className="om-game-board-list">
      {board.entries.map(entry => {
        const descriptor = MECHANIC_DESCRIPTORS[entry.mechanicId];
        if (!descriptor) return null;
        const title = t(descriptor.title);
        const cover = descriptor.coverKind.kind === 'genre'
          ? genreCovers[descriptor.coverKind.key]
          : settingCovers[descriptor.coverKind.key];
        const gapText = t('{hits} market hits · {count} templates', {
          hits: entry.marketHits,
          count: entry.templateCount,
        });
        const keywords = entry.seoKeywords.slice(0, 2).join(' · ');
        const ctaLabel = createsOriginal ? t('Create original') : t('Play now');
        return <li key={entry.mechanicId}>
          <div className="om-game-board-row" data-top={entry.rank <= 3 || undefined} data-guided-row={guidedItemKey === entry.mechanicId || undefined} data-opportunity={entry.mechanicId}>
            <Button
              variant="plain"
              type="button"
              className="om-game-board-main"
              aria-label={`${t('Rank {rank}', { rank: entry.rank })} · ${title} · ${gapText}`}
              onClick={() => onCreate(entry)}
            >
              <span className="om-game-board-rank" aria-hidden="true">{entry.rank}</span>
              <span className="om-game-board-thumb" aria-hidden="true">
                {cover && <img src={cover} alt="" loading="lazy" decoding="async" />}
                <span className="om-game-board-thumb-badge" data-kind="mechanic">
                  <RemixIcon name="puzzle-fill" size={11} />
                </span>
              </span>
              <span className="om-game-board-name">
                <strong>{title}</strong>
                <span className="om-game-board-metric" aria-hidden="true">{gapText}</span>
                <span className="om-game-board-author" aria-hidden="true">{keywords}</span>
              </span>
            </Button>
            <span className="om-game-board-action-wrap">
              <Button
                variant="plain"
                type="button"
                className="om-game-board-action"
                data-tone={createsOriginal ? 'accent' : undefined}
                data-guided={guidedItemKey === entry.mechanicId || undefined}
                title={`${ctaLabel}: ${title}`}
                aria-label={`${ctaLabel}: ${title}`}
                onClick={() => onCreate(entry)}
              >
                <RemixIcon name={createsOriginal ? 'flashlight-line' : 'play-fill'} size={12} />
                <span>{ctaLabel}</span>
              </Button>
              {guidedItemKey === entry.mechanicId && <PointingHandCue />}
            </span>
          </div>
        </li>;
      })}
    </ol>
    <p className="om-game-board-formula">{t(copy.formula)}</p>
  </section>;
}

export function formatMetric(
  metric: LeaderboardEntry['metric'],
  locale: string,
  t: (key: string, values?: Record<string, string | number>) => string,
  trendMeta?: LeaderboardEntry['trendMeta'],
) {
  switch (metric.unit) {
    case 'h5_source': return t(genreLabels[metric.value as keyof typeof genreLabels] ?? String(metric.value));
    case 'trend_heat': {
      const regionName = trendMeta ? t(REGION_LABELS[trendMeta.region]) : t('All regions');
      return t('{region} heat {value}', { region: regionName, value: metric.value });
    }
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
