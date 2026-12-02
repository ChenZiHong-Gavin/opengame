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

it('renders Workflows inside the Studios list without a badge, opens scene tabs over all workflow cards and recent runs', async () => {
  const props = await renderNav();
  const workflowsBtn = sidebarButton('Workflows');
  expect(workflowsBtn).toBeTruthy();
  expect(workflowsBtn.querySelector('[data-nav-badge]')).toBeNull();
  expect(workflowsBtn.getAttribute('aria-current')).toBeNull();

  // Open mega menu via trigger button.
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Workflows · Topics, campaigns and roles"]')!;
  await act(async () => {
    trigger.click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  const menu = document.querySelector<HTMLElement>('.om-creative-menu-workflows')!;
  expect(menu).not.toBeNull();
  // Scene tabs over one card per workflow, each with its cover, studio name and what it hands back.
  const sceneTabs = [...menu.querySelectorAll<HTMLButtonElement>('[data-studio-scene-tab]')];
  expect(sceneTabs.map(tab => tab.textContent)).toEqual(['All scenes', 'E-commerce', 'Marketing', 'Social', 'Film']);
  const tiles = [...menu.querySelectorAll<HTMLButtonElement>('[data-scenario-tile]')];
  expect(tiles).toHaveLength(scenarioDefinitions.length);
  expect(tiles.map(tile => tile.dataset.scenarioTile)).toEqual(scenarioDefinitions.map(s => s.id));
  expect(tiles.find(tile => tile.dataset.scenarioTile === 'black-friday')?.textContent).toContain('Promo Kit Studio');
  await act(async () => sceneTabs[1].click());
  expect([...menu.querySelectorAll<HTMLButtonElement>('[data-scenario-tile]')].map(tile => tile.dataset.scenarioTile))
    .toEqual(['design-full-chain', 'black-friday']);
  await act(async () => sceneTabs[0].click());

  // Lazy recent run appears in footer and opens with runId.
  const runBtn = menu.querySelector<HTMLButtonElement>('.om-scenario-mega-run')!;
  expect(runBtn).not.toBeNull();
  expect(runBtn.textContent).toContain('Holiday Tote Campaign');
  await act(async () => runBtn.click());
  expect(props.onOpenScenario).toHaveBeenCalledWith('black-friday', '11111111-1111-1111-1111-111111111111');

  // Reopen and click a scenario tile directly.
  await act(async () => trigger.click());
  const designTile = document.querySelector<HTMLButtonElement>('[data-scenario-tile="design-full-chain"]')!;
  await act(async () => designTile.click());
  expect(props.onOpenScenario).toHaveBeenLastCalledWith('design-full-chain', undefined);

  // Reopen and click All workflows footer button.
  await act(async () => trigger.click());
  const allBtn = document.querySelector<HTMLButtonElement>('.om-scenario-mega-all')!;
  expect(allBtn.textContent).toContain('All workflows');
  await act(async () => allBtn.click());
  expect(props.onOpenScenarioHub).toHaveBeenCalledOnce();
});

it('sets aria-current="page" on Workflows for hub and active scenario routes, and highlights the active tile', async () => {
  await renderNav({ currentPage: null, scenarioActive: 'hub' });
  expect(sidebarButton('Workflows').getAttribute('aria-current')).toBe('page');

  await renderNav({ currentPage: null, scenarioActive: 'ai-influencer' as ScenarioId });
  expect(sidebarButton('Workflows').getAttribute('aria-current')).toBe('page');
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Workflows · Topics, campaigns and roles"]')!;
  await act(async () => trigger.click());
  expect(document.querySelector('[data-scenario-tile="ai-influencer"]')?.getAttribute('aria-current')).toBe('page');
  expect(document.querySelector('[data-scenario-tile="black-friday"]')?.getAttribute('aria-current')).toBeNull();
});

it('opens Workflows from the collapsed Studios flyout and keeps hub navigation working', async () => {
  localStorage.setItem('openmotion.app-sidebar.studios-expanded', '0');
  const props = await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Studios · More Studio"]')!;
  await act(async () => trigger.click());
  const flyout = document.querySelector<HTMLElement>('.om-sidebar-studios-flyout')!;
  expect(flyout).not.toBeNull();
  const flyoutWorkflows = [...flyout.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('Workflows'))!;
  expect(flyoutWorkflows).toBeTruthy();
  await act(async () => flyoutWorkflows.click());
  expect(props.onOpenScenarioHub).toHaveBeenCalledOnce();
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

it('leads the studio group with Game Studio then Motion Studio and keeps every other studio after them', async () => {
  await renderNav();
  const labels = [...container.querySelectorAll<HTMLElement>('.om-app-sidebar-sublist .om-app-sidebar-item-label')].map(el => el.textContent?.trim());
  expect(labels.slice(0, 3)).toEqual(['Game Studio', 'Motion Studio', 'Design Studio']);
  expect(labels.filter(label => label === 'Game Studio' || label === 'Motion Studio')).toHaveLength(2);
  expect(labels).toContain('Cinema Studio');
});

it('announces controlled flyout panels and moves/restores keyboard focus on open and Escape', async () => {
  await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Workflows · Topics, campaigns and roles"]')!;
  expect(trigger.getAttribute('aria-controls')).toBeNull();
  trigger.focus();

  // detail === 0 models keyboard activation (Enter/Space) on a native button.
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  const panel = document.getElementById('om-sidebar-flyout-workflows')!;
  expect(panel).not.toBeNull();
  expect(trigger.getAttribute('aria-controls')).toBe('om-sidebar-flyout-workflows');
  expect(panel.contains(document.activeElement)).toBe(true);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  expect(document.getElementById('om-sidebar-flyout-workflows')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
