// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { BLACK_FRIDAY_HERO_ENDS_AT, BLACK_FRIDAY_HERO_STARTS_AT, useExploreCampaign } from './campaignAttribution';

vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./useMediaCatalog', () => ({
  useMediaCatalog: () => ({ catalog: { models: [], status: { providers: [] } }, failed: false, retry: () => {} }),
}));
vi.mock('./ExploreTemplates', () => ({
  ExploreActionLabel: () => null,
  ExploreTemplateCard: () => null,
  TemplatePromptAction: () => null,
  useExploreTemplates: () => ({ pages: [], loading: false, error: null, retry: () => {} }),
  useExploreTemplateShelf: () => ({ items: [], categories: [], industries: [], collection: null, loading: false, error: null, retry: () => {} }),
}));
vi.mock('./useTemplatePlayback', () => ({
  EXPLORE_TEMPLATE_PLAYERS: 4,
  useTemplatePlayback: () => new Set<string>(),
  useTemplatePlaybackActive: () => false,
  useTemplatePlaybackStore: () => ({
    subscribe: () => () => {},
    isPlaying: () => false,
    getSnapshot: () => new Set<string>(),
    setPriority: () => {},
  }),
}));
vi.mock('../design/scenes/ExploreDesignSection', () => ({ ExploreDesignSection: () => null }));

import { BLACK_FRIDAY_CORRIDOR_ARTWORKS } from './blackFridayCorridorArtworks';
import { ExploreBlackFridaySpotlight } from './ExploreBlackFridaySpotlight';
import { ExploreStudios } from './ExploreStudios';
import { clearSkillPreviewCache } from './useSkillPreview';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const chrome: WorkspaceChrome = {
  openModelSettings: vi.fn(),
  openProviderSettings: vi.fn(),
  openAccountSettings: vi.fn(),
  openSubscriptionSettings: vi.fn(),
  openLibrary: vi.fn(),
  openSkills: vi.fn(),
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function renderExplore(onModelHub = vi.fn()) {
  function ExploreTestPage() {
    const filters = { community: null, medium: null };
    const campaign = useExploreCampaign(filters);
    return <I18nProvider initialLocale="zh-CN">
      <WorkspaceChromeContext.Provider value={chrome}>
        <ExploreStudios
          active
          campaign={campaign}
          filters={filters}
          onNavigate={vi.fn()}
          onChooseStudio={vi.fn()}
          onSelectDesignScene={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionEditor={vi.fn()}
          motionEditorDisabled={false}
          onSkill={vi.fn()}
          onOpenBlackFriday={vi.fn()}
          onModel={vi.fn()}
          onModelHub={onModelHub}
          onCreators={vi.fn()}
          onMcp={vi.fn()}
        />
      </WorkspaceChromeContext.Provider>
    </I18nProvider>;
  }
  act(() => root.render(<ExploreTestPage />));
  return { onModelHub };
}

it('keeps the previous Explore layout before 2026-11-25 20:00 +08:00', () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(BLACK_FRIDAY_HERO_STARTS_AT - 1000);
  renderExplore();

  expect(container.querySelector('[data-bf-hero]')).toBeNull();
  expect(container.querySelector('[data-bf-spotlight]')).toBeNull();
  expect(container.querySelector('h1.om-explore-title')).not.toBeNull();
});

it('shows the Black Friday hero and spotlight cards during the campaign window and opens Seedance / GPT Image hubs', () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(BLACK_FRIDAY_HERO_STARTS_AT);
  const { onModelHub } = renderExplore();

  expect(container.querySelector('[data-bf-hero]')).not.toBeNull();
  expect(container.querySelector('[data-bf-spotlight]')).not.toBeNull();
  expect(container.querySelector('h1.om-explore-title')).toBeNull();

  const seedanceCard = container.querySelector<HTMLButtonElement>('[data-scene="seedance-2-5"]')!;
  const gptImageCard = container.querySelector<HTMLButtonElement>('[data-scene="gpt-image-2-6"]')!;
  expect(seedanceCard).not.toBeNull();
  expect(gptImageCard).not.toBeNull();

  act(() => seedanceCard.click());
  act(() => gptImageCard.click());
  expect(onModelHub).toHaveBeenNthCalledWith(1, 'seedance-2-5');
  expect(onModelHub).toHaveBeenNthCalledWith(2, 'gpt-image-2-6');
});

it('removes the Black Friday hero and restores the previous Explore layout right after 2026-12-04 23:59:59 +08:00', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(BLACK_FRIDAY_HERO_ENDS_AT - 1000);
  renderExplore();

  expect(container.querySelector('[data-bf-hero]')).not.toBeNull();
  expect(container.querySelector('[data-bf-spotlight]')).not.toBeNull();

  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(container.querySelector('[data-bf-hero]')).toBeNull();
  expect(container.querySelector('[data-bf-spotlight]')).toBeNull();
  expect(container.querySelector('h1.om-explore-title')).not.toBeNull();
});

it('keeps the Black Friday 3D corridor artwork deck bounded to owned WebP/AVIF hub covers and lazy-loads deeper rings', () => {
  expect(BLACK_FRIDAY_CORRIDOR_ARTWORKS.length).toBeGreaterThanOrEqual(18);
  expect(BLACK_FRIDAY_CORRIDOR_ARTWORKS.length).toBeLessThanOrEqual(24);
  expect(new Set(BLACK_FRIDAY_CORRIDOR_ARTWORKS).size).toBe(BLACK_FRIDAY_CORRIDOR_ARTWORKS.length);
  for (const src of BLACK_FRIDAY_CORRIDOR_ARTWORKS) {
    expect(src).not.toMatch(/\.png(?:\?|$)/i);
    expect(src).not.toContain('higgsfield.ai');
    expect(src).not.toContain('/api/app-image');
    expect(src).not.toContain('pbs.twimg.com');
    if (/^https?:\/\//i.test(src)) {
      expect(src).toMatch(/^https:\/\/releases\.open-design\.ai\//);
    }
  }

  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(BLACK_FRIDAY_HERO_STARTS_AT);
  renderExplore();

  const hero = container.querySelector<HTMLElement>('[data-bf-hero]');
  expect(hero?.getAttribute('data-playing')).toBe('true');

  const corridorImgs = [...container.querySelectorAll<HTMLImageElement>('[data-bf-hero] [data-corridor-tile="art"] img')];
  expect(corridorImgs.length).toBeGreaterThan(0);
  expect(corridorImgs.some(img => img.getAttribute('loading') === 'eager')).toBe(true);
  expect(corridorImgs.some(img => img.getAttribute('loading') === 'lazy')).toBe(true);
  expect(corridorImgs.every(img => img.getAttribute('fetchpriority') === 'low')).toBe(true);
  expect(new Set(corridorImgs.map(img => img.getAttribute('src'))).size).toBeLessThanOrEqual(24);
});

it('does not schedule idle requestAnimationFrame loops in a visible ExploreBlackFridaySpotlight until edge-pan interaction', () => {
  const OriginalIO = globalThis.IntersectionObserver;
  const OriginalRO = globalThis.ResizeObserver;
  let ioCallback: IntersectionObserverCallback | null = null;
  let ioTarget: Element | null = null;
  let roCallback: ResizeObserverCallback | null = null;

  class MockIntersectionObserver {
    constructor(cb: IntersectionObserverCallback) { ioCallback = cb; }
    observe(target: Element) { ioTarget = target; }
    unobserve() {}
    disconnect() {}
  }
  class MockResizeObserver {
    constructor(cb: ResizeObserverCallback) { roCallback = cb; }
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;
  globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  try {
    act(() => root.render(
      <I18nProvider initialLocale="en">
        <ExploreBlackFridaySpotlight
          active
          onNavigate={vi.fn()}
          onOpenMotionEditor={vi.fn()}
          motionEditorDisabled={false}
          onOpenBlackFriday={vi.fn()}
          onModelHub={vi.fn()}
        />
      </I18nProvider>,
    ));

    const viewport = container.querySelector<HTMLDivElement>('.om-spotlight-edge-viewport')!;
    const track = container.querySelector<HTMLDivElement>('.om-spotlight-edge-track')!;
    expect(viewport).not.toBeNull();
    expect(track).not.toBeNull();
    Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 1000 });
    Object.defineProperty(viewport, 'scrollWidth', { configurable: true, value: 1800 });
    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 1800 });
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 1000,
      width: 1000,
      top: 0,
      bottom: 400,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    act(() => {
      roCallback?.([], {} as ResizeObserver);
      ioCallback?.([{ isIntersecting: true, target: ioTarget! } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(rafSpy).not.toHaveBeenCalled();

    act(() => {
      viewport.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 950, pointerType: 'mouse' }));
    });
    expect(rafSpy).toHaveBeenCalledTimes(1);
  } finally {
    rafSpy.mockRestore();
    globalThis.IntersectionObserver = OriginalIO;
    globalThis.ResizeObserver = OriginalRO;
  }
});

it('keeps the resolved hover clip source intact on first hover and releases media on unhover', async () => {
  clearSkillPreviewCache();
  const OriginalIO = globalThis.IntersectionObserver;
  let ioCallback: IntersectionObserverCallback | null = null;
  let ioTarget: Element | null = null;

  class MockIntersectionObserver {
    constructor(cb: IntersectionObserverCallback) { ioCallback = cb; }
    observe(target: Element) { ioTarget = target; }
    unobserve() {}
    disconnect() {}
  }

  let resolveFetch!: (response: Response) => void;
  const fetchPromise = new Promise<Response>(resolve => { resolveFetch = resolve; });
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValue(fetchPromise);
  const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:motion-hover-preview');
  const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const loadSpy = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;

  try {
    act(() => root.render(
      <I18nProvider initialLocale="en">
        <ExploreBlackFridaySpotlight
          active
          onNavigate={vi.fn()}
          onOpenMotionEditor={vi.fn()}
          motionEditorDisabled={false}
          onOpenBlackFriday={vi.fn()}
          onModelHub={vi.fn()}
        />
      </I18nProvider>,
    ));

    act(() => {
      ioCallback?.([{ isIntersecting: true, target: ioTarget! } as IntersectionObserverEntry], {} as IntersectionObserver);
    });

    const motionCard = container.querySelector<HTMLButtonElement>('[data-scene="motion"]')!;
    expect(motionCard).not.toBeNull();

    act(() => {
      motionCard.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(motionCard.querySelector('video')).toBeNull();

    await act(async () => {
      resolveFetch({
        ok: true,
        blob: async () => new Blob(['mp4'], { type: 'video/mp4' }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });

    const video = motionCard.querySelector<HTMLVideoElement>('video');
    expect(video).not.toBeNull();
    expect(video!.getAttribute('src')).toBe('blob:motion-hover-preview');
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(loadSpy).not.toHaveBeenCalled();

    act(() => {
      video!.dispatchEvent(new Event('playing'));
    });
    expect(video!.style.opacity).toBe('1');

    act(() => {
      motionCard.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    });
    expect(motionCard.querySelector('video')).toBeNull();
    expect(video!.getAttribute('src')).toBeNull();
    expect(pauseSpy).toHaveBeenCalled();
    expect(loadSpy).toHaveBeenCalled();
  } finally {
    clearSkillPreviewCache();
    fetchSpy.mockRestore();
    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
    playSpy.mockRestore();
    pauseSpy.mockRestore();
    loadSpy.mockRestore();
    globalThis.IntersectionObserver = OriginalIO;
  }
});
