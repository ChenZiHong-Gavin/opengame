// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../../tracking/core';
import { studioEvents } from '../../../../tracking/events';
import { loadReportingTransport } from '../reporting';
import { trackMotion } from '../tracking';
import { bundledGames, communityGames, isMarketGame } from './gameCatalog';
import { GameLeaderboards } from './GameLeaderboards';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text, locale: 'en' }) }));

const observed = new Map<Element, (ratio: number) => void>();
let hidden = false;
const packets = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties: properties as Record<string, unknown> }));
const boardViews = () => packets().filter(row => row.event === 'surface_view' && row.properties.element === 'leaderboard');
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const header = (id: string) => document.querySelector(`[data-leaderboard-id="${id}"]`)!;
const intersect = (id: string, ratio: number) => act(() => { observed.get(header(id))!(ratio); });

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  observed.clear();
  hidden = false;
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
  await act(async () => root.render(<GameLeaderboards games={games} getTitle={game => game.title} onOpen={() => {}} />));
});

afterEach(async () => {
  await act(async () => root.render(null));
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('reports the tab view once and shows the first-release boards in order', () => {
  expect(packets().filter(row => row.properties.element === 'library')).toHaveLength(1);
  expect([...document.querySelectorAll('[data-leaderboard-id]')].map(node => node.getAttribute('data-leaderboard-id'))).toEqual(['monetize', 'origin_earn', 'social', 'new']);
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
  intersect('origin_earn', 1); advance(1500);
  expect(boardViews()).toHaveLength(0);
  hidden = false;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  advance(1000);
  expect(boardViews()).toEqual([{ event: 'surface_view', properties: expect.objectContaining({ leaderboard_id: 'origin_earn', leaderboard_data: 'mock' }) }]);
});

it('reports chip presses and ranked game opens with the board and rank, within the tracking contract', async () => {
  const chips = [...document.querySelectorAll<HTMLButtonElement>('.om-game-boards-chip')];
  await act(async () => chips[2].click());
  const second = document.querySelectorAll<HTMLButtonElement>('[data-board="social"] .om-game-board-row')[1];
  await act(async () => second.click());
  const clicks = packets().filter(row => row.event === 'ui_click');
  expect(clicks).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ element: 'collection_tab', leaderboard_id: 'social' }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'open_game', leaderboard_id: 'social', position: 2 }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});
