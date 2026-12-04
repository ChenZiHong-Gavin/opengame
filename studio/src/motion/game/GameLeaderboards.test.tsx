// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import rawExternalFeed from '../../../../shared/external-playable-games.json';
import type { GameCard } from '../../../../shared/game-contract';
import { validProperties } from '../../../../tracking/core';
import { studioEvents } from '../../../../tracking/events';
import { loadReportingTransport } from '../reporting';
import { trackMotion } from '../tracking';
import {
  getExternalPlayableGamesSnapshot,
  parseExternalPlayableCatalog,
  resetExternalCoverOriginHealthForTest,
  seedExternalPlayableCatalogForTest,
} from './externalPlayableGames';
import { bundledGames, communityGames, isMarketGame } from './gameCatalog';
import { GameLeaderboards, type OpportunitySelection } from './GameLeaderboards';
import { bundledMarketTrendsSnapshot } from './gameMarketTrends';
import {
  seedLiveMarketTrendsSnapshotForTest,
  seedProductTrendBoardCatalogForTest,
  type ProductTrendBoardCatalog,
} from './gameTrendBoard';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({
  useI18n: () => ({
    t: (text: string, values?: Record<string, string | number>) =>
      values
        ? text.replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match))
        : text,
    locale: 'en',
  }),
}));

const parsedExternalFeed = parseExternalPlayableCatalog(rawExternalFeed)!;
const observed = new Map<Element, (ratio: number) => void>();
let hidden = false;
const packets = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties: properties as Record<string, unknown> }));
const boardViews = () => packets().filter(row => row.event === 'surface_view' && row.properties.element === 'leaderboard');
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const header = (id: string) => document.querySelector(`[data-leaderboard-id="${id}"]`)!;
const intersect = (id: string, ratio: number) => act(() => { observed.get(header(id))!(ratio); });

const sampleTrendCatalog: ProductTrendBoardCatalog = {
  schemaVersion: 1,
  generatedAt: '2026-12-03T04:00:00.000Z',
  snapshotDate: '2026-12-03',
  surface: 'trend_board',
  totalPublished: 2,
  items: [
    {
      canonicalId: 'wordjamscrewpuzzle',
      title: 'Word Jam - Screw Puzzle',
      tier: 'S',
      ageRating: 'all',
      trendScore7d: 79.3,
      trendScore1d: 66.3,
      rankDelta7d: 16,
      isNewEntry: false,
      pinnedRank: null,
      primaryPlatform: 'google-play-gb',
      platforms: ['google-play-gb', 'ios-us'],
      regions: ['us-eu'],
      embedPlayable: false,
      iconUrl: 'https://releases.open-design.ai/open-game/feeds/covers/tb-screw.jpg',
      trendReason: '7日飙升 +16名 · 2平台共振',
      tags: {
        genre: ['screw-puzzle'],
        mechanic: ['screw-pull'],
        monetization: ['iaa'],
        build_complexity: ['light'],
        art_style: ['cute-2d'],
        view_control: ['portrait-onehand'],
      },
    },
    {
      canonicalId: 'arrowpuzzle',
      title: 'Arrow Puzzle',
      tier: 'A',
      ageRating: 'all',
      trendScore7d: 62.5,
      trendScore1d: 51.0,
      rankDelta7d: -3,
      isNewEntry: false,
      pinnedRank: null,
      primaryPlatform: 'playgama',
      platforms: ['playgama'],
      regions: ['global-h5'],
      embedPlayable: false,
      iconUrl: 'https://releases.open-design.ai/open-game/feeds/covers/tb-arrow.jpg',
      trendReason: '',
      tags: {
        genre: ['parking-sort'],
        monetization: ['iaa'],
        build_complexity: ['light'],
      },
    },
  ],
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const openedGames: GameCard[] = [];
const openedOrigins: Array<{ id: string; data: string } | undefined> = [];
const remixedGames: GameCard[] = [];
const createdOpportunities: OpportunitySelection[] = [];

const getGames = () => [...communityGames, ...bundledGames].filter(isMarketGame);

async function renderBoards(props: Partial<Parameters<typeof GameLeaderboards>[0]> = {}) {
  await act(async () => root.render(
    <GameLeaderboards
      games={getGames()}
      externalGames={getExternalPlayableGamesSnapshot()}
      getTitle={game => game.title}
      onOpen={(game, origin) => { openedGames.push(game); openedOrigins.push(origin); }}
      onRemix={game => remixedGames.push(game)}
      onCreateFromTrend={opp => createdOpportunities.push(opp)}
      defaultRegion="global"
      {...props}
    />,
  ));
}

beforeEach(async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  resetExternalCoverOriginHealthForTest();
  seedExternalPlayableCatalogForTest(parsedExternalFeed);
  seedProductTrendBoardCatalogForTest(null);
  seedLiveMarketTrendsSnapshotForTest(bundledMarketTrendsSnapshot);
  observed.clear();
  hidden = false;
  openedGames.length = 0;
  openedOrigins.length = 0;
  remixedGames.length = 0;
  createdOpportunities.length = 0;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) { observed.set(target, ratio => this.callback([{ target, isIntersecting: ratio > 0, intersectionRatio: ratio }])); }
    disconnect() {}
  });
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.useFakeTimers();
  await loadReportingTransport();
  vi.mocked(trackMotion).mockClear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await renderBoards();
});

afterEach(async () => {
  await act(async () => root.render(null));
  container.remove();
  seedExternalPlayableCatalogForTest(null);
  seedProductTrendBoardCatalogForTest(null);
  seedLiveMarketTrendsSnapshotForTest(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('renders the 3 orthogonal views when live trend board is available and falls back cleanly when offline', async () => {
  expect(packets().filter(row => row.properties.element === 'library')).toHaveLength(1);
  // Offline/unseeded: falls back to Playable & Remix + Blue-ocean opportunities (no multi-column horizontal clutter).
  expect([...document.querySelectorAll('[data-view-tab]')].map(node => node.getAttribute('data-view-tab')))
    .toEqual(['playable_remix', 'opportunities']);
  expect(document.querySelector('[data-view-tab="playable_remix"]')?.getAttribute('aria-selected')).toBe('true');

  // Regional sub-board ordering promotes WeChat earners to 2nd position for cn.
  expect([...document.querySelectorAll('[data-playable-sort]')].map(node => node.getAttribute('data-playable-sort')))
    .toEqual(['market_trends', 'social', 'new', 'h5_playable', 'monetize']);

  await renderBoards({ defaultRegion: 'cn', trendBoardCatalog: sampleTrendCatalog });
  expect([...document.querySelectorAll('[data-view-tab]')].map(node => node.getAttribute('data-view-tab')))
    .toEqual(['trend_board', 'playable_remix', 'opportunities']);

  // Keyboard navigation across primary view tabs.
  const trendTab = document.querySelector<HTMLButtonElement>('[data-view-tab="trend_board"]')!;
  await act(async () => {
    trendTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(document.querySelector('[data-view-tab="playable_remix"]')?.getAttribute('aria-selected')).toBe('true');
  expect([...document.querySelectorAll('[data-playable-sort]')].map(node => node.getAttribute('data-playable-sort')))
    .toEqual(['market_trends', 'monetize', 'social', 'new', 'h5_playable']);
});

it('counts a board only after its header stays at least half visible for one second and pauses when hidden', async () => {
  const socialChip = document.querySelector<HTMLButtonElement>('[data-playable-sort="social"]')!;
  await act(async () => socialChip.click());

  intersect('social', 0.49); advance(1500);
  expect(boardViews()).toHaveLength(0);
  intersect('social', 0.5); advance(999);
  expect(boardViews()).toHaveLength(0);
  advance(1);
  expect(boardViews()).toEqual([{ event: 'surface_view', properties: expect.objectContaining({ area: 'game_leaderboard', leaderboard_id: 'social', leaderboard_data: 'live' }) }]);
  intersect('social', 0); intersect('social', 1); advance(2000);
  expect(boardViews()).toHaveLength(1);

  hidden = true;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const h5Chip = document.querySelector<HTMLButtonElement>('[data-playable-sort="h5_playable"]')!;
  await act(async () => h5Chip.click());
  intersect('h5_playable', 1); advance(1500);
  expect(boardViews()).toHaveLength(1);
  hidden = false;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  advance(1000);
  expect(boardViews()).toHaveLength(2);
  expect(boardViews()[1]).toEqual({ event: 'surface_view', properties: expect.objectContaining({ leaderboard_id: 'h5_playable', leaderboard_data: 'live' }) });
});

it('opens verified external H5 games directly in frame and never exposes Remix on any H5 row', async () => {
  const h5Chip = document.querySelector<HTMLButtonElement>('[data-playable-sort="h5_playable"]')!;
  await act(async () => h5Chip.click());
  vi.mocked(trackMotion).mockClear();

  const h5Actions = [...document.querySelectorAll<HTMLButtonElement>('[data-board="h5_playable"] .om-game-board-action')];
  expect(h5Actions.length).toBe(parsedExternalFeed.games.length);
  for (const btn of h5Actions) {
    expect(btn.getAttribute('data-action')).toBe('play');
    expect(btn.textContent).toContain('Play');
  }
  expect(document.querySelector('[data-board="h5_playable"] .om-game-board-action[data-action="remix"]')).toBeNull();

  const playgamaRow = document.querySelector('[data-board="h5_playable"] .om-game-board-row[data-provider="playgama"]')!;
  const actionBtn = playgamaRow.querySelector<HTMLButtonElement>('.om-game-board-action')!;
  await act(async () => actionBtn.click());
  expect(openedGames).toHaveLength(1);
  expect(openedGames[0].external?.embeddable).toBe(true);
  expect(remixedGames).toHaveLength(0);
  const clicks = packets().filter(row => row.event === 'ui_click');
  expect(clicks).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ area: 'game_leaderboard', element: 'open_game', leaderboard_id: 'h5_playable' }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('reports sub-tab clicks, game opens, inline Remix, and blue-ocean creation within the tracking contract', async () => {
  const firstRemix = document.querySelectorAll<HTMLButtonElement>('[data-board="market_trends"] .om-game-board-action')[0];
  await act(async () => firstRemix.click());
  expect(remixedGames).toHaveLength(1);

  const socialChip = document.querySelector<HTMLButtonElement>('[data-playable-sort="social"]')!;
  await act(async () => socialChip.click());
  const secondPlay = document.querySelectorAll<HTMLButtonElement>('[data-board="social"] .om-game-board-main')[1];
  await act(async () => secondPlay.click());
  expect(openedGames).toHaveLength(1);
  expect(openedOrigins[0]).toEqual({ id: 'social', data: 'live' });

  const oppTab = document.querySelector<HTMLButtonElement>('[data-view-tab="opportunities"]')!;
  await act(async () => oppTab.click());
  const firstOppCta = document.querySelectorAll<HTMLButtonElement>('[data-board="opportunities"] .om-game-board-action')[0];
  await act(async () => firstOppCta.click());
  expect(createdOpportunities).toHaveLength(1);
  expect(createdOpportunities[0].mechanicId).toBe('stone-gacha');
  expect(createdOpportunities[0].prompt).toContain('original');

  const clicks = packets().filter(row => row.event === 'ui_click');
  expect(clicks).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ element: 'remix_game', leaderboard_id: 'market_trends', position: 1 }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'collection_tab', leaderboard_id: 'social' }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'open_game', leaderboard_id: 'social', position: 2 }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'collection_tab', leaderboard_id: 'opportunities' }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'try_prompt', leaderboard_id: 'opportunities', position: 1, filter_value: 'stone-gacha' }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('prevents duplicate Remix/Create triggers on rapid double clicks and avoids dead opportunity CTAs without onCreateFromTrend', async () => {
  const firstRemix = document.querySelectorAll<HTMLButtonElement>('[data-board="market_trends"] .om-game-board-action')[0];
  await act(async () => {
    firstRemix.click();
    firstRemix.click();
  });
  expect(remixedGames).toHaveLength(1);

  const oppTab = document.querySelector<HTMLButtonElement>('[data-view-tab="opportunities"]')!;
  await act(async () => oppTab.click());
  const firstOpp = document.querySelectorAll<HTMLButtonElement>('[data-board="opportunities"] .om-game-board-action')[0];
  await act(async () => {
    firstOpp.click();
    firstOpp.click();
  });
  expect(createdOpportunities).toHaveLength(1);

  vi.mocked(trackMotion).mockClear();
  await renderBoards({ onCreateFromTrend: undefined, defaultView: 'opportunities' });
  expect(document.querySelector('[data-opportunity="stone-gacha"]')).toBeNull();
  const oppAction = document.querySelector<HTMLButtonElement>('[data-board="opportunities"] .om-game-board-action')!;
  expect(oppAction.textContent).toContain('Play');
  await act(async () => oppAction.click());
  expect(openedGames).toHaveLength(1);
  expect(packets().filter(row => row.event === 'ui_click')).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ element: 'open_game', leaderboard_id: 'opportunities', position: 1 }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('shows one pointing-hand cue on a visible top-3 CTA and dismisses automatically', () => {
  expect(document.querySelector('.om-game-board-guide-hand')).toBeNull();
  const topAction = document.querySelector('[data-board="market_trends"] .om-game-board-row[data-top] .om-game-board-action')!;
  act(() => { observed.get(topAction)!(1); });
  const hands = document.querySelectorAll('.om-game-board-guide-hand');
  expect(hands).toHaveLength(1);
  expect(hands[0].querySelector('img')?.getAttribute('src')).toBeTruthy();
  const guidedRow = hands[0].closest('.om-game-board-row')!;
  expect(guidedRow.getAttribute('data-top')).toBe('true');
  advance(5000);
  expect(document.querySelector('.om-game-board-guide-hand')).toBeNull();
});

it('loads external H5 covers directly with no-referrer, falls back to the cover proxy, and uses branded placeholder on failure', async () => {
  const externalCards = getExternalPlayableGamesSnapshot();
  expect(externalCards.length).toBeGreaterThanOrEqual(5);
  for (const card of externalCards) {
    expect(card.cover).toMatch(/^\/motion-api\/games\/external-cover\/ext-/);
  }
  const h5Chip = document.querySelector<HTMLButtonElement>('[data-playable-sort="h5_playable"]')!;
  await act(async () => h5Chip.click());

  const imgs = [...document.querySelectorAll<HTMLImageElement>('[data-board="h5_playable"] .om-game-board-thumb img')];
  expect(imgs.length).toBe(parsedExternalFeed.games.length);
  for (const img of imgs) {
    expect(img.getAttribute('src')).toMatch(/^https:\/\/releases\.open-design\.ai\/open-game\/feeds\/covers\//);
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
  }
  expect(imgs[0].getAttribute('loading')).toBe('eager');
  expect(imgs[6]?.getAttribute('loading')).toBe('lazy');

  act(() => {
    imgs[0].dispatchEvent(new Event('error'));
    imgs[1].dispatchEvent(new Event('error'));
    imgs[2].dispatchEvent(new Event('error'));
  });
  for (const img of imgs) {
    expect(img.getAttribute('src')).toMatch(/^\/motion-api\/games\/external-cover\/ext-/);
  }

  act(() => {
    imgs[0].dispatchEvent(new Event('error'));
    imgs[1].dispatchEvent(new Event('error'));
    imgs[2].dispatchEvent(new Event('error'));
  });
  expect(document.querySelectorAll('[data-board="h5_playable"] .om-game-board-thumb img')).toHaveLength(0);
  expect(document.querySelectorAll('[data-board="h5_playable"] .om-game-board-thumb-placeholder')).toHaveLength(imgs.length);
});

it('keeps region select labels clean and hides custom scores, tier ratings, and small-print clutter', async () => {
  const trigger = document.querySelector<HTMLButtonElement>('.om-game-region-select')!;
  expect(trigger.textContent?.trim()).toBe('All regions');
  expect(trigger.textContent).not.toMatch(/\(\d/);

  await act(async () => trigger.click());
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options.map(option => option.textContent?.trim())).toEqual([
    'All regions',
    'China',
    'United States',
    'Japan & Korea',
    'Global H5',
  ]);
  for (const option of options) {
    expect(option.textContent).not.toMatch(/\(\d/);
  }
  // No confusing heat scores, sample counts, subtitles, or redundant footers.
  expect(document.querySelector('.om-game-boards-footnote')).toBeNull();
  expect(document.querySelector('.om-game-board-subtitle')).toBeNull();
  expect(document.body.textContent).not.toMatch(/heat \d+|chart hits|Based on public chart samples/i);

  const chinaOption = options.find(option => option.textContent?.trim() === 'China')!;
  await act(async () => chinaOption.click());
  expect(trigger.textContent?.trim()).toBe('China');

  // Blue-ocean opportunities show plain crowding status without arbitrary numeric scores or hit/template ratios.
  const oppTab = document.querySelector<HTMLButtonElement>('[data-view-tab="opportunities"]')!;
  await act(async () => oppTab.click());
  expect(document.querySelector('.om-game-opp-bar-track')).toBeNull();
  const oppBadges = [...document.querySelectorAll('.om-game-opp-badge')].map(el => el.textContent?.trim() ?? '');
  expect(oppBadges.length).toBeGreaterThan(0);
  for (const text of oppBadges) {
    expect(text).not.toMatch(/\d/);
  }
  expect(document.querySelector('[data-board="opportunities"]')?.textContent).not.toMatch(/market hits|templates/i);
});
