// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scenarioDefinitions, type ScenarioId } from '../../../shared/scenarios';
import { I18nProvider } from '../i18n/I18n';
import { AppSidebar, type AppNavigationProps } from './AppSidebar';
import { selectMegaMenuRecentRuns } from './ScenarioMegaMenu';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';

vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account: null, refresh: vi.fn() }) }));
vi.mock('./githubRepository', async importOriginal => ({
  ...await importOriginal<typeof import('./githubRepository')>(),
  readRepositoryStars: vi.fn(async () => 4100),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement;

const noop = () => {};
const chromeValue: WorkspaceChrome = {
  openLibrary: noop,
  openSkills: noop,
  openSettings: noop,
  openAssets: noop,
  openHome: noop,
  registerEditor: noop,
  assetsOpen: false,
  hasProject: false,
  narrow: false,
  navigationCollapsed: false,
  projectNavigation: null,
  settingsOpen: false,
  workspace: { projects: [] } as unknown as WorkspaceChrome['workspace'],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('openmotion.app-sidebar.studios-expanded', '1');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes('/motion-api/phase1/call') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (body?.arguments?.action === 'scenario' && body?.arguments?.scenario?.command === 'list') {
          return Response.json({
            runs: [
              {
                id: '11111111-1111-1111-1111-111111111111',
                scenarioId: 'black-friday',
                title: 'Holiday Tote Campaign',
                createdAt: 1000,
                updatedAt: 2000,
                archivedAt: null,
                revision: 2,
                activeStepId: 'product-images',
                poolCount: 3,
                doneSteps: 1,
                pendingJobs: 0,
              },
            ],
            nextOffset: null,
          });
        }
      }
      return Response.json({ models: [], status: { providers: [] } });
    }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function baseProps(overrides: Partial<AppNavigationProps> = {}): AppNavigationProps {
  return {
    currentPage: 'explore',
    activeChatId: null,
    destination: null,
    specialty: null,
    motionActive: false,
    settings: null,
    trackingPage: 'explore',
    scenarioActive: null,
    onNewTask: vi.fn(),
    onOpenAgentStart: vi.fn(),
    onSelectChat: vi.fn(),
    onOpenPage: vi.fn(),
    onNavigate: vi.fn(),
    onChooseStudio: vi.fn(),
    onOpenScenario: vi.fn(),
    onOpenScenarioHub: vi.fn(),
    openSettings: vi.fn(),
    openAsset: vi.fn(),
    onCommunity: vi.fn(),
    onSkill: vi.fn(),
    ...overrides,
  };
}

async function renderNav(overrides: Partial<AppNavigationProps> = {}) {
  const props = baseProps(overrides);
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WorkspaceChromeContext.Provider value={chromeValue}>
          <div data-motion-studio="">
            <AppSidebar {...props} onCollapse={noop} />
          </div>
        </WorkspaceChromeContext.Provider>
      </I18nProvider>,
    );
  });
  return props;
}

function sidebarButton(label: string) {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    btn => btn.querySelector('.om-app-sidebar-item-label')?.textContent?.trim() === label,
  )!;
}

it('opens Super Agent creation modes and launches game creation from the navigation spotlight', async () => {
  const props = await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="New task · Features"]')!;
  await act(async () => trigger.click());
  const menu = document.querySelector('.om-creative-menu-agent')!;
  const cards = [...menu.querySelectorAll<HTMLButtonElement>('.om-scene-tile')];
  const more = [...menu.querySelectorAll<HTMLButtonElement>('.om-agent-nav-list button')];
  expect(cards.map(card => card.querySelector('strong')?.textContent)).toEqual(['Build a game', 'Generate image', 'Generate video', 'Create audio']);
  expect(cards[0].querySelector('[data-nav-badge="New"]')?.textContent).toBe('New');
  expect(more.map(row => row.textContent)).toEqual(['Coding', 'Cinema Video', 'Create slides', 'Build a website']);
  await act(async () => cards[2].click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('motion');

  await act(async () => trigger.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.om-agent-nav-list button')!.click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('coding');

  await act(async () => trigger.click());
  const spotlight = document.querySelector<HTMLButtonElement>('.om-creative-menu-agent .om-audio-menu-spotlight')!;
  expect(spotlight.querySelector('[data-nav-badge="New"]')?.textContent).toBe('New');
  expect(spotlight.querySelector('strong')?.textContent).toBe('Build a minigame in minutes');
  await act(async () => spotlight.click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('game');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('replaces the standalone Workflows item with OpenAds inside the Studios list', async () => {
  const props = await renderNav();
  expect(sidebarButton('Workflows')).toBeUndefined();
  const adsBtn = sidebarButton('OpenAds');
  expect(adsBtn).toBeTruthy();
  expect(adsBtn.querySelector('[data-nav-badge="New"]')?.textContent).toBe('New');
  expect(adsBtn.getAttribute('aria-current')).toBeNull();

  await act(async () => adsBtn.click());
  expect(props.onChooseStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'ads', title: 'OpenAds' }));
});

it('sets aria-current="page" on OpenAds for scenario hub and active scenario routes', async () => {
  await renderNav({ currentPage: null, scenarioActive: 'hub' });
  expect(sidebarButton('OpenAds').getAttribute('aria-current')).toBe('page');

  await renderNav({ currentPage: null, scenarioActive: 'ai-influencer' as ScenarioId });
  expect(sidebarButton('OpenAds').getAttribute('aria-current')).toBe('page');
});

it('opens OpenAds from the collapsed Studios flyout without rendering a duplicate Workflows button', async () => {
  localStorage.setItem('openmotion.app-sidebar.studios-expanded', '0');
  const props = await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Studios · More Studio"]')!;
  await act(async () => trigger.click());
  const flyout = document.querySelector<HTMLElement>('.om-sidebar-studios-flyout')!;
  expect(flyout).not.toBeNull();
  const buttons = [...flyout.querySelectorAll<HTMLButtonElement>('button')];
  expect(buttons.find(btn => btn.textContent?.includes('Workflows'))).toBeUndefined();
  const flyoutAds = buttons.find(btn => btn.textContent?.includes('OpenAds'))!;
  expect(flyoutAds).toBeTruthy();
  await act(async () => flyoutAds.click());
  expect(props.onChooseStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'ads', title: 'OpenAds' }));
});

it('deduplicates recent runs per sub-workflow and caps the mega-menu recent strip to 3 items with overflow count', () => {
  const mk = (id: string, scenarioId: ScenarioId, title: string, updatedAt: number, archivedAt: number | null = null) => ({
    id,
    scenarioId,
    title,
    createdAt: updatedAt - 1000,
    updatedAt,
    archivedAt,
    revision: 1,
    activeStepId: 'brief',
    poolCount: 0,
    doneSteps: 0,
    pendingJobs: 0,
  });

  const { visible, hiddenCount } = selectMegaMenuRecentRuns([
    mk('r1', 'black-friday', 'Black Friday Latest', 5000),
    mk('r2', 'black-friday', 'Black Friday Older Duplicate', 4500),
    mk('r3', 'motion-full-chain', 'Motion Film Draft', 4000),
    mk('r4', 'design-full-chain', 'Landing Page Draft', 3500),
    mk('r5', 'ai-influencer', 'Creator Episode', 3000),
    mk('r6', 'gemini-4-neon', 'Archived Neon', 2500, 2600),
  ]);

  expect(visible.map(r => r.id)).toEqual(['r1', 'r3', 'r4']);
  expect(hiddenCount).toBe(2);
});

it('leads the studio group with Game Studio then OpenAds and Motion Studio and keeps every other studio after them', async () => {
  await renderNav();
  const labels = [...container.querySelectorAll<HTMLElement>('.om-app-sidebar-sublist .om-app-sidebar-item-label')].map(el => el.textContent?.trim());
  expect(labels.slice(0, 4)).toEqual(['Game Studio', 'OpenAds', 'Motion Studio', 'Design Studio']);
  expect(labels.filter(label => label === 'Game Studio' || label === 'OpenAds' || label === 'Motion Studio')).toHaveLength(3);
  expect(labels).toContain('Cinema Studio');
});

it('localizes OpenAds right next to Game Studio across all 11 supported locales', async () => {
  const locales = [
    ['zh-CN', '宣发工作室'],
    ['en', 'OpenAds'],
    ['ja', 'OpenAds'],
    ['ko', 'OpenAds'],
    ['de', 'OpenAds'],
    ['fr', 'OpenAds'],
    ['ru', 'OpenAds'],
    ['es', 'OpenAds'],
    ['pt-BR', 'OpenAds'],
    ['it', 'OpenAds'],
    ['tr', 'OpenAds'],
  ] as const;
  for (const [locale, expectedLabel] of locales) {
    await act(async () => {
      root!.render(
        <I18nProvider key={locale} initialLocale={locale}>
          <WorkspaceChromeContext.Provider value={chromeValue}>
            <AppSidebar {...baseProps()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    const labels = [...container.querySelectorAll<HTMLElement>('.om-app-sidebar-sublist .om-app-sidebar-item-label')].map(el => el.textContent?.trim());
    expect(labels[1], locale).toBe(expectedLabel);
  }
});

it('announces controlled flyout panels and moves/restores keyboard focus on open and Escape', async () => {
  await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="New task · Features"]')!;
  expect(trigger.getAttribute('aria-controls')).toBeNull();
  trigger.focus();

  // detail === 0 models keyboard activation (Enter/Space) on a native button.
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  const panel = document.getElementById('om-sidebar-flyout-agent')!;
  expect(panel).not.toBeNull();
  expect(trigger.getAttribute('aria-controls')).toBe('om-sidebar-flyout-agent');
  expect(panel.contains(document.activeElement)).toBe(true);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  expect(document.getElementById('om-sidebar-flyout-workflows')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
