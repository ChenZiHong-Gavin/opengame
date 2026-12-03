import '../assets.css';
import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import { rankSearchResults } from '../../../../shared/fuzzy-search';
import { findTechniqueStudio } from '../../../../shared/studio-catalog';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  ASSET_WORKSPACE_NARROW_MAX_WIDTH,
  contentInlineSize,
  resolveAssetGridLayout,
} from '../../hooks/useVirtualGridRows';
import { isClientCacheEnabled } from '../../utils/clientCacheMode';
import { initializeWorkspaceHistory, workspaceHistoryIndex, writeWorkspaceHistory } from '../../utils/workspaceHistory';
import { workspacePageHref } from '../workspacePageRouting';
import { coverUrl, gameApi, genreCovers, genreLabels } from './gameCatalog';
import { reportGameAssetClick } from './gameTracking';

/**
 * Games the user made in Game Studio, shown in Assets. They are read from the game catalogue and merged into the
 * Assets view only; they are not stored in the asset library.
 */
export type MyGames = { games: GameCard[] | null; error: boolean; retry: () => void };

// Drafts change state while the Agent builds them, so the list refreshes while Assets is visible.
const refreshMs = 5000;
const HAS_MY_GAMES_KEY = 'openmotion.assets.has-my-games';

let cachedMyGames: GameCard[] | null = null;

function readCachedHasMyGames(): boolean {
  if (!isClientCacheEnabled() || typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(HAS_MY_GAMES_KEY) !== '0';
  } catch {
    return true;
  }
}

function writeCachedHasMyGames(hasGames: boolean): void {
  if (!isClientCacheEnabled() || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(HAS_MY_GAMES_KEY, hasGames ? '1' : '0');
  } catch { /* ignore unavailable storage */ }
}

export function useMyGames(active: boolean): MyGames {
  const [games, setGames] = useState<GameCard[] | null>(() => (isClientCacheEnabled() ? cachedMyGames : null));
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    let cancelled = false, pending = false;
    const load = async () => {
      if (pending || document.hidden) return; pending = true;
      try {
        const { games: all } = await gameApi.catalog();
        if (cancelled) return;
        const mine = all.filter(game => game.source === 'mine').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        if (isClientCacheEnabled()) {
          cachedMyGames = mine;
          writeCachedHasMyGames(mine.length > 0);
        }
        setGames(current => JSON.stringify(current) === JSON.stringify(mine) ? current : mine);
        setError(false);
      } catch { if (!cancelled) setError(true); } finally { pending = false; }
    };
    void load();
    const timer = setInterval(() => void load(), refreshMs);
    return () => { cancelled = true; clearInterval(timer); };
  }, [active, attempt]);
  return { games, error, retry: useCallback(() => { setError(false); setAttempt(value => value + 1); }, []) };
}

// Titles follow Game Studio: the game's own translation, 做同款 drafts and option-only drafts are shown readably.
import { useGameTitle } from './GameStudio';

const statusLabels: Record<GameCard['status'], string> = { draft: 'Waiting for your Agent', building: 'Agent is running', ready: 'Ready to publish', failed: 'Not finished', published: 'Published' };

/** Game Studio opens the game's detail page from `/studios/game?game=<id>` (legacy `?page=game&game=<id>` redirects). */
export function openGameStudio(id?: string) {
  const studio = findTechniqueStudio('game');
  if (!studio) return;
  const target = new URL(workspacePageHref(location.href, { specialty: studio, skill: null, templates: false }), location.href);
  target.searchParams.delete('game');
  if (id) target.searchParams.set('game', id);
  initializeWorkspaceHistory();
  const index = workspaceHistoryIndex();
  // Back returns to Assets, like other pages opened from a page.
  writeWorkspaceHistory(target, false, { page: index === null ? null : { href: location.href, index }, settings: null });
}

function GameAssetTileSkeleton() {
  return <div className="om-asset-tile om-card om-asset-skeleton-tile" aria-hidden="true">
    <div className="om-asset-open">
      <span className="om-asset-preview om-media-surface" data-kind="game">
        <Skeleton className="om-asset-poster-skeleton" />
      </span>
      <span className="om-asset-tile-caption">
        <Skeleton className="om-asset-skeleton-line" style={{ width: '72%' }} />
        <Skeleton className="om-asset-skeleton-subline" style={{ width: '44%' }} />
      </span>
    </div>
  </div>;
}

function GameAssetTile({ game }: { game: GameCard }) {
  const { t } = useI18n();
  const title = useGameTitle()(game);
  const cover = coverUrl(game) ?? genreCovers[game.genre];
  const imgRef = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(false);
  useLayoutEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) setLoaded(true);
  }, [cover]);
  return <div className="om-asset-tile om-card">
    <Button variant="plain" className="om-nav-item om-asset-open" aria-label={t('Open {title} in Game Studio', { title })} onClick={() => { reportGameAssetClick('open_game', game); openGameStudio(game.id); }}>
      <span className="om-asset-preview om-media-surface" data-kind="game">
        {cover ? <>{!loaded && <Skeleton className="om-asset-poster-skeleton" />}<img ref={imgRef} src={cover} alt="" loading="lazy" decoding="async" onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} /></> : <RemixIcon name="gamepad-line" size={32} />}
        <span className="om-asset-game-status" data-tone={game.status}>{game.status === 'building' && <RemixIcon name="loader-4-line" size={13} />}{t(statusLabels[game.status])}</span>
      </span>
      <span className="om-asset-tile-caption"><strong title={title}>{title}</strong><span className="om-muted">{t(genreLabels[game.genre])}{game.multiplayer ? ` · ${t('Multiplayer')}` : ''}</span></span>
    </Button>
  </div>;
}

/** The Games category: every game the user made, or a way into Game Studio when there are none. */
export function GameAssetsGrid({ data, query }: { data: MyGames; query: string }) {
  const { t } = useI18n();
  const title = useGameTitle();
  const shown = useMemo(
    () =>
      rankSearchResults(data.games ?? [], query, game => ({
        id: game.id,
        title: title(game),
        subtitle: t(genreLabels[game.genre]),
        description: game.description,
        tags: [game.genre, ...(game.style ? [game.style] : []), ...(game.setting ? [game.setting] : [])],
        aliases: [
          game.title,
          ...Object.values(game.i18n ?? {}).flatMap(loc => [loc?.title ?? '', loc?.description ?? '']),
        ],
      })).map(r => r.item),
    [data.games, query, title, t],
  );
  if (data.error && !data.games) return <div className="om-empty"><RemixIcon name="error-warning-line" size={32} /><p>{t('Could not load games')}</p><Button variant="ghost" className="om-button h-auto" onClick={data.retry}>{t('Retry')}</Button></div>;
  if (!data.games) return <div className="om-asset-grid">{Array.from({ length: estimateGameRowColumns() }, (_, i) => <GameAssetTileSkeleton key={i} />)}</div>;
  if (!data.games.length) return <div className="om-empty om-asset-empty"><RemixIcon name="gamepad-line" size={40} /><h2 className="om-subtitle">{t('No games yet')}</h2>
    <p className="om-muted">{t('Games you make in Game Studio appear here, including drafts your Agent is still building.')}</p>
    <Button variant="ghost" className="om-button h-auto" data-primary onClick={() => { reportGameAssetClick('open_game_studio'); openGameStudio(); }}><RemixIcon name="gamepad-line" size={16} />{t('Go to Game Studio')}</Button></div>;
  if (!shown.length) return <div className="om-empty om-asset-empty"><RemixIcon name="search-line" size={40} /><h2 className="om-subtitle">{t('No matching games')}</h2></div>;
  return <div className="om-asset-grid">{shown.map(game => <GameAssetTile key={game.id} game={game} />)}</div>;
}

export function estimateGameRowColumns(): number {
  if (typeof window === 'undefined') return 4;
  // Approximate .om-assets-host (workspace) and .om-assets-main (gallery) content widths.
  const sidebarWidth = window.innerWidth >= 768 ? 248 : 0;
  const workspaceWidth = Math.max(0, window.innerWidth - sidebarWidth);
  const galleryPadding = workspaceWidth <= ASSET_WORKSPACE_NARROW_MAX_WIDTH ? 32 : 48;
  const galleryWidth = Math.max(1, workspaceWidth - galleryPadding);
  return resolveAssetGridLayout({
    galleryWidth,
    workspaceWidth,
    inAssetsMain: true,
    compact: false,
  }).columns;
}

/** The All category: one row of the newest games above the library, hidden when there are none. */
export function GameAssetsRow({ data, onViewAll }: { data: MyGames; onViewAll: () => void }) {
  const { t } = useI18n();
  const row = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(estimateGameRowColumns);
  const loadingSkeleton = data.games === null && !data.error && readCachedHasMyGames();
  const count = data.games?.length ?? 0;
  const visible = loadingSkeleton || count > 0;
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const main = element.closest<HTMLElement>('.om-assets-main');
    const workspace = element.closest<HTMLElement>('.om-assets-host');
    const measure = () => {
      const mainWidth = main ? contentInlineSize(main) : 0;
      const galleryWidth = mainWidth > 0 ? mainWidth : Math.round(element.clientWidth);
      const workspaceWidth = workspace ? contentInlineSize(workspace) : 0;
      if (galleryWidth <= 0 && workspaceWidth <= 0) return;
      const next = resolveAssetGridLayout({
        galleryWidth,
        workspaceWidth,
        inAssetsMain: Boolean(main) || galleryWidth > 0,
        compact: false,
      }).columns;
      setColumns(prev => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (main && main !== element) observer.observe(main);
    if (workspace && workspace !== element && workspace !== main) observer.observe(workspace);
    return () => observer.disconnect();
  }, [visible]);
  if (!visible) return null;
  if (loadingSkeleton) {
    return <section className="om-asset-games om-asset-games-skeleton" aria-busy="true" aria-label={t('Games')}>
      <header className="om-asset-games-heading">
        <h2 className="om-subtitle">{t('Games')}</h2>
        <Skeleton style={{ width: 64, height: 22 }} />
      </header>
      <div ref={row} className="om-asset-grid">
        {Array.from({ length: columns }, (_, index) => <GameAssetTileSkeleton key={index} />)}
      </div>
    </section>;
  }
  return <section className="om-asset-games" aria-label={t('Games')}>
    <header className="om-asset-games-heading"><h2 className="om-subtitle">{t('Games')}</h2>
      <Button variant="plain" className="om-nav-item" data-compact onClick={() => { reportGameAssetClick('view_all_games'); onViewAll(); }}>{t('View all')}<RemixIcon name="arrow-right-s-line" size={14} /></Button></header>
    <div ref={row} className="om-asset-grid">{data.games!.slice(0, columns).map(game => <GameAssetTile key={game.id} game={game} />)}</div>
  </section>;
}
