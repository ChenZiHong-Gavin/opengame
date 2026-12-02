// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';
import { I18nProvider } from '../i18n/I18n';
import { bundledGames } from '../motion/game/gameCatalog';

const sent: { event: string; properties: Record<string, unknown> }[] = [];
vi.mock('../motion/tracking', () => ({
  trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => {
    sent.push({ event, properties });
    return 'queued';
  }),
}));

const { loadReportingTransport } = await import('../motion/reporting');
await loadReportingTransport();
const { ModeResourceShowcase, SUPER_AGENT_MODES } = await import('./ModeResourceShowcase');

const gameMode = SUPER_AGENT_MODES.find(mode => mode.id === 'game')!;
let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  sent.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ games: bundledGames.slice(0, 6) }),
  })));
});

afterEach(() => {
  if (root) {
    act(() => { root!.unmount(); });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reports Super Agent game market open, filter, search, and remix events matching the studio telemetry schema', async () => {
  const onPlayGame = vi.fn();
  const onRemixGame = vi.fn(async () => null);
  const onOpenModelHub = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <I18nProvider>
        <ModeResourceShowcase
          active
          mode={gameMode}
          attachments={[]}
          onToggleAttachment={() => {}}
          onPlayGame={onPlayGame}
          onRemixGame={onRemixGame}
          onOpenModelHub={onOpenModelHub}
          composer={<div />}
          onApplyTemplate={() => {}}
          onPickPrompt={() => {}}
          onOpenAllResources={() => {}}
          onClose={() => {}}
        />
      </I18nProvider>,
    );
  });

  // Flush initial catalog fetch microtasks.
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });

  const fableCta = container.querySelector<HTMLButtonElement>('.om-fable-spotlight-cta');
  expect(fableCta).toBeTruthy();
  await act(async () => { fableCta!.click(); });
  expect(onOpenModelHub).toHaveBeenCalledWith('fable-5-2');

  const tileCover = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover');
  expect(tileCover).toBeTruthy();
  await act(async () => { tileCover!.click(); });
  expect(onPlayGame).toHaveBeenCalledTimes(1);

  const remixButton = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix');
  expect(remixButton).toBeTruthy();
  await act(async () => { remixButton!.click(); });

  const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab'));
  const portraitTab = tabs.find(tab => tab.textContent?.includes('Portrait'));
  if (portraitTab) {
    await act(async () => { portraitTab.click(); });
  }

  const searchInput = container.querySelector<HTMLInputElement>('input[aria-label="Search games"]');
  expect(searchInput).toBeTruthy();
  await act(async () => {
    searchInput!.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(searchInput, 'zzznomatch');
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { vi.advanceTimersByTime(450); });

  const clicks = sent.filter(row => row.event === 'ui_click').map(row => row.properties);
  expect(clicks.some(row => row.area === 'game_market' && row.element === 'open_collection' && row.collection_id === 'fable-5-2' && row.hub_id === 'fable-5-2')).toBe(true);
  expect(clicks.some(row => row.area === 'game_market' && row.element === 'open_game' && typeof row.game_id === 'string')).toBe(true);
  expect(clicks.some(row => row.area === 'game_market' && row.element === 'remix_game' && typeof row.game_id === 'string')).toBe(true);
  expect(clicks.some(row => row.area === 'game_market' && row.element === 'search_focus')).toBe(true);
  if (portraitTab) {
    expect(clicks.some(row => row.area === 'game_market' && row.element === 'category_select')).toBe(true);
  }

  const searches = sent.filter(row => row.event === 'game_search_result').map(row => row.properties);
  expect(searches).toEqual([
    expect.objectContaining({
      page_name: 'creative_studio',
      studio_id: 'game',
      area: 'game_market',
      search_keyword: 'zzznomatch',
      result_count: 0,
      outcome: 'success',
    }),
  ]);

  // Switching to Leaderboards while a query remains in the search box must NOT emit a spurious search result.
  const leaderboardTab = tabs.find(tab => /leaderboard/i.test(tab.textContent ?? ''));
  if (leaderboardTab) {
    const countBeforeLeaderboard = sent.filter(row => row.event === 'game_search_result').length;
    await act(async () => { leaderboardTab.click(); });
    await act(async () => { vi.advanceTimersByTime(450); });
    const afterLeaderboard = sent.filter(row => row.event === 'game_search_result');
    expect(afterLeaderboard.length).toBe(countBeforeLeaderboard);
  }

  for (const row of sent) {
    expect(validProperties(studioEvents, row.event, row.properties), `${row.event} ${JSON.stringify(row.properties)}`).toBe(true);
  }
});
