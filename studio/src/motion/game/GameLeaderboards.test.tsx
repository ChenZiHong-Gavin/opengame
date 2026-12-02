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
  seedExternalPlayableCatalogForTest,
} from './externalPlayableGames';
import { bundledGames, communityGames, isMarketGame } from './gameCatalog';
import { GameLeaderboards, type OpportunitySelection } from './GameLeaderboards';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text, locale: 'en' }) }));

const parsedExternalFeed = parseExternalPlayableCatalog(rawExternalFeed)!;
const observed = new Map<Element, (ratio: number) => void>();
let hidden = false;
const packets = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties: properties as Record<string, unknown> }));
const boardViews = () => packets().filter(row => row.event === 'surface_view' && row.properties.element === 'leaderboard');
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const header = (id: string) => document.querySelector(`[data-leaderboard-id="${id}"]`)!;
const intersect = (id: string, ratio: number) => act(() => { observed.get(header(id))!(ratio); });

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const openedGames: GameCard[] = [];
const remixedGames: GameCard[] = [];
const createdOpportunities: OpportunitySelection[] = [];

beforeEach(async () => {
  seedExternalPlayableCatalogForTest(parsedExternalFeed);
  observed.clear();
  hidden = false;
  openedGames.length = 0;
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
  const games = [...communityGames, ...bundledGames].filter(isMarketGame);
  const externalGames = getExternalPlayableGamesSnapshot();
  await act(async () => root.render(
    <GameLeaderboards
      games={games}
      externalGames={externalGames}
      getTitle={game => game.title}
      onOpen={game => openedGames.push(game)}
      onRemix={game => remixedGames.push(game)}
      onCreateFromTrend={opp => createdOpportunities.push(opp)}
    />,
  ));
});

afterEach(async () => {
  await act(async () => root.render(null));
  container.remove();
  seedExternalPlayableCatalogForTest(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('reports the tab view once and shows live/curated boards in order without platform bookmark bars or mock columns', () => {
  expect(packets().filter(row => row.properties.element === 'library')).toHaveLength(1);
  expect(document.querySelector('.om-game-portals')).toBeNull();
  expect([...document.querySelectorAll('[data-leaderboard-id]')].map(node => node.getAttribute('data-leaderboard-id')))
    .toEqual(['h5_playable', 'market_trends', 'opportunities', 'monetize', 'social', 'new']);
});

it('counts a board only after its header stays at least half visible for one second', () => {
  intersect('social', 0.49); advance(1500);
  expect(boardViews()).toHaveLength(0);
  intersect('social', 0.5); advance(999);
  expect(boardViews()).toHaveLength(0);
  advance(1);
  expect(boardViews()).toEqual([{ event: 'surface_view', properties: expect.objectContaining({ area: 'game_leaderboard', leaderboard_id: 'social', leaderboard_data: 'live' }) }]);
  intersect('social', 0); intersect('social', 1); advance(2000);
  expect(boardViews()).toHaveLength(1);
});

it('does not count a board while the page is hidden', () => {
  hidden = true;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  intersect('h5_playable', 1); advance(1500);
  expect(boardViews()).toHaveLength(0);
  hidden = false;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  advance(1000);
  expect(boardViews()).toEqual([{ event: 'surface_view', properties: expect.objectContaining({ leaderboard_id: 'h5_playable', leaderboard_data: 'live' }) }]);
});

it('opens verified single external H5 games directly in frame and never exposes Remix on any H5 row', async () => {
  const h5Actions = [...document.querySelectorAll<HTMLButtonElement>('[data-board="h5_playable"] .om-game-board-action')];
  expect(h5Actions.length).toBeGreaterThanOrEqual(5);
  for (const btn of h5Actions) {
    expect(btn.getAttribute('data-action')).toBe('play');
    expect(btn.textContent).toContain('Play now');
  }
  expect(document.querySelector('[data-board="h5_playable"] .om-game-board-action[data-action="remix"]')).toBeNull();

  const playgamaRow = document.querySelector('[data-board="h5_playable"] .om-game-board-row[data-provider="playgama"]')!;
  expect(playgamaRow).toBeTruthy();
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

it('reports chip presses, game opens, inline Remix, and original opportunity creation within the tracking contract', async () => {
  const chips = [...document.querySelectorAll<HTMLButtonElement>('.om-game-boards-chip')];
  await act(async () => chips[4].click());

  const secondPlay = document.querySelectorAll<HTMLButtonElement>('[data-board="social"] .om-game-board-main')[1];
  await act(async () => secondPlay.click());
  expect(openedGames).toHaveLength(1);

  const firstRemix = document.querySelectorAll<HTMLButtonElement>('[data-board="market_trends"] .om-game-board-action')[0];
  await act(async () => firstRemix.click());
  expect(remixedGames).toHaveLength(1);
  expect(openedGames).toHaveLength(1);

  const firstOppCta = document.querySelectorAll<HTMLButtonElement>('[data-board="opportunities"] .om-game-board-action')[0];
  await act(async () => firstOppCta.click());
  expect(createdOpportunities).toHaveLength(1);
  expect(createdOpportunities[0].mechanicId).toBe('stone-gacha');
  expect(createdOpportunities[0].prompt).toContain('original');

  const clicks = packets().filter(row => row.event === 'ui_click');
  expect(clicks).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ element: 'collection_tab', leaderboard_id: 'social' }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'open_game', leaderboard_id: 'social', position: 2 }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'remix_game', leaderboard_id: 'market_trends', position: 1 }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'try_prompt', leaderboard_id: 'opportunities', position: 1, filter_value: 'stone-gacha' }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('prevents duplicate Remix triggers on rapid double clicks and avoids dead opportunity CTAs when onCreateFromTrend is omitted', async () => {
  const firstRemix = document.querySelectorAll<HTMLButtonElement>('[data-board="market_trends"] .om-game-board-action')[0];
  await act(async () => {
    firstRemix.click();
    firstRemix.click();
  });
  expect(remixedGames).toHaveLength(1);
  expect(packets().filter(row => row.event === 'ui_click' && row.properties.element === 'remix_game')).toHaveLength(1);

  const games = [...communityGames, ...bundledGames].filter(isMarketGame);
  const externalGames = getExternalPlayableGamesSnapshot();
  vi.mocked(trackMotion).mockClear();
  await act(async () => root.render(
    <GameLeaderboards games={games} externalGames={externalGames} getTitle={game => game.title} onOpen={game => openedGames.push(game)} />,
  ));
  expect(document.querySelector('[data-opportunity="stone-gacha"]')).toBeNull();
  const oppAction = document.querySelector<HTMLButtonElement>('[data-board="opportunities"] .om-game-board-action')!;
  expect(oppAction.textContent).toContain('Play now');
  await act(async () => oppAction.click());
  expect(openedGames).toHaveLength(1);
  expect(packets().filter(row => row.event === 'ui_click')).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ element: 'open_game', leaderboard_id: 'opportunities', position: 1 }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('shows one pointing-hand cue on a random top-3 CTA once scrolled into view and dismisses automatically', () => {
  expect(document.querySelector('.om-game-board-guide-hand')).toBeNull();
  const boardsRoot = document.querySelector('.om-game-boards')!;
  act(() => { observed.get(boardsRoot)!(0.35); });
  const hands = document.querySelectorAll('.om-game-board-guide-hand');
  expect(hands).toHaveLength(1);
  expect(hands[0].querySelector('img')?.getAttribute('src')).toBeTruthy();
  const guidedRow = hands[0].closest('.om-game-board-row')!;
  expect(guidedRow.getAttribute('data-top')).toBe('true');
  advance(5000);
  expect(document.querySelector('.om-game-board-guide-hand')).toBeNull();
});
