// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import repositoryMedia from '../../../../repository-media.json';
import type { GameCard } from '../../../../shared/game-contract';
import {
  GameMasonry,
  VIEWPORT_PREVIEW_SCROLL_SETTLE_MS,
  VIEWPORT_AFTER_SCROLL_DELAY_MS,
  VIEWPORT_AUTOPLAY_DELAY_MS,
  VIEWPORT_STAGGER_STEP_MS,
} from './GameMasonry';

function expectedPreviewSrc(id: string) {
  const entry = repositoryMedia.files.find(file => file.path === `library/game-previews/${id}.mp4`);
  return entry?.url ?? `/game-preview-drafts/${id}.mp4`;
}

it('keeps the hovered highlight playing through scroll and releases it on exit or backgrounding', async () => {
  const games = [
    { id: 'castle-crush', source: 'template', orientation: 'portrait' },
    { id: 'community-what-the-water-keeps', source: 'community' },
    { id: 'no-clip', source: 'template' },
  ] as GameCard[];
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const hitTest = vi.spyOn(document, 'elementFromPoint').mockReturnValue(null);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const motion = vi.spyOn(window, 'matchMedia');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const matches = vi.spyOn(reduced, 'matches', 'get').mockReturnValue(false);
  motion.mockReturnValue(reduced);
  const card = (id: string) => container.querySelector<HTMLElement>(`[data-game-preview-id="${id}"]`)!;
  const video = () => container.querySelector('video');
  const hover = async (id: string, pointerType = 'mouse') => act(async () => {
    card(id).dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType }));
    vi.advanceTimersByTime(250);
  });
  const scrollTo = async (target: Element) => act(async () => {
    hitTest.mockReturnValue(target);
    container.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(20);
  });

  try {
    await act(async () => root.render(<GameMasonry games={games} render={(game, _aspectRatio, preview) => (
      <article key={game.id} data-game-preview-id={game.id}><img alt="" />{preview}</article>
    )} />));
    await hover('no-clip');
    await hover('castle-crush', 'touch');
    expect(video()).toBeNull();
    expect(play).not.toHaveBeenCalled();

    const poster = card('castle-crush').querySelector('img');
    await hover('castle-crush');
    const first = video()!;
    expect(first.getAttribute('src')).toBe(expectedPreviewSrc('castle-crush'));
    expect(first.muted && first.loop && first.hasAttribute('playsinline')).toBe(true);
    expect(first.style.visibility).toBe('hidden');
    await act(async () => first.dispatchEvent(new Event('playing')));
    expect(first.style.visibility).toBe('visible');
    expect(card('castle-crush').querySelector('img')).toBe(poster);

    await act(async () => card('castle-crush').dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, pointerType: 'mouse', clientX: 100, clientY: 120,
    })));
    await scrollTo(poster!);
    expect(hitTest).toHaveBeenLastCalledWith(100, 120);
    expect(video()).toBe(first);
    expect(play).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();

    await scrollTo(card('community-what-the-water-keeps'));
    expect(video()).toBeNull();
    await act(async () => vi.advanceTimersByTime(250));
    expect(container.querySelectorAll('video')).toHaveLength(1);
    expect(pause.mock.instances).toContain(first);
    expect(first.getAttribute('src')).toBeNull();
    expect(video()?.getAttribute('src')).toBe(expectedPreviewSrc('community-what-the-water-keeps'));
    await scrollTo(container);
    expect(video()).toBeNull();

    await hover('community-what-the-water-keeps');
    await act(async () => card('community-what-the-water-keeps').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body })));
    expect(video()).toBeNull();

    await hover('community-what-the-water-keeps');
    hidden.mockReturnValue(true);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(video()).toBeNull();

    hidden.mockReturnValue(false);
    matches.mockReturnValue(true);
    await hover('community-what-the-water-keeps');
    expect(video()).toBeNull();

    matches.mockReturnValue(false);
    await hover('castle-crush');
    const failed = video()!;
    await act(async () => failed.dispatchEvent(new Event('error')));
    expect(failed.style.visibility).toBe('hidden');
    expect(failed.getAttribute('src')).toBeNull();
    expect(card('castle-crush').querySelector('img')).toBe(poster);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    for (const spy of [play, pause, load, hitTest, hidden, motion, matches]) spy.mockRestore();
    vi.useRealTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

it('cascades visible viewport cards sequentially along scroll direction and unmounts off-screen cards', async () => {
  const games = [
    { id: 'castle-crush', source: 'template', orientation: 'portrait' },
    { id: 'community-what-the-water-keeps', source: 'community', orientation: 'landscape' },
    { id: 'catch-goose-3d', source: 'template', orientation: 'portrait' },
    { id: 'no-clip', source: 'template', orientation: 'landscape' },
  ] as GameCard[];

  type EntryInit = {
    target: Element;
    isIntersecting: boolean;
    intersectionRatio: number;
    boundingClientRect?: { top: number; left: number };
  };
  let ioCallback: ((entries: IntersectionObserverEntry[]) => void) | null = null;
  const observed = new Set<Element>();
  const originalIO = globalThis.IntersectionObserver;
  class FakeIntersectionObserver {
    constructor(cb: IntersectionObserverCallback) {
      ioCallback = entries => cb(entries, this as unknown as IntersectionObserver);
    }
    observe(el: Element) { observed.add(el); }
    unobserve(el: Element) { observed.delete(el); }
    disconnect() { observed.clear(); }
    takeRecords() { return []; }
  }
  globalThis.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver;

  const scroller = document.body.appendChild(document.createElement('div'));
  scroller.style.overflowY = 'auto';
  const container = scroller.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const motion = vi.spyOn(window, 'matchMedia');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const matches = vi.spyOn(reduced, 'matches', 'get').mockReturnValue(false);
  motion.mockReturnValue(reduced);
  const card = (id: string) => container.querySelector<HTMLElement>(`[data-game-preview-id="${id}"]`)!;
  const emitIO = async (items: EntryInit[]) => act(async () => {
    ioCallback?.(items.map(it => ({
      ...it,
      boundingClientRect: it.boundingClientRect ?? { top: 0, left: 0 },
    })) as unknown as IntersectionObserverEntry[]);
  });
  const playingSrcs = () => Array.from(container.querySelectorAll('video')).map(v => v.getAttribute('src'));

  try {
    await act(async () => root.render(<GameMasonry games={games} render={(game, _aspectRatio, preview) => (
      <article key={game.id} data-game-preview-id={game.id}><img alt="" />{preview}</article>
    )} />));

    // Only cards that actually have hosted preview videos should be observed.
    expect(observed.has(card('castle-crush'))).toBe(true);
    expect(observed.has(card('community-what-the-water-keeps'))).toBe(true);
    expect(observed.has(card('catch-goose-3d'))).toBe(true);
    expect(observed.has(card('no-clip'))).toBe(false);

    // Three cards enter the viewport at different vertical rows (default direction: top -> bottom).
    await emitIO([
      { target: card('catch-goose-3d'), isIntersecting: true, intersectionRatio: 0.7, boundingClientRect: { top: 420, left: 0 } },
      { target: card('castle-crush'), isIntersecting: true, intersectionRatio: 0.9, boundingClientRect: { top: 40, left: 0 } },
      { target: card('community-what-the-water-keeps'), isIntersecting: true, intersectionRatio: 0.8, boundingClientRect: { top: 220, left: 0 } },
    ]);

    // Cover stays visible before lead dwell completes; fast-scrolled bottom card exits and never loads.
    await act(async () => vi.advanceTimersByTime(VIEWPORT_AUTOPLAY_DELAY_MS - 100));
    expect(playingSrcs()).toHaveLength(0);
    await emitIO([{ target: card('catch-goose-3d'), isIntersecting: false, intersectionRatio: 0 }]);

    // At lead delay, ONLY the topmost card starts first (no sudden whole-screen pop).
    await act(async () => vi.advanceTimersByTime(150));
    expect(playingSrcs()).toEqual([expectedPreviewSrc('castle-crush')]);

    // After one stagger step, the next card down cascades in.
    await act(async () => vi.advanceTimersByTime(VIEWPORT_STAGGER_STEP_MS));
    expect(playingSrcs().sort()).toEqual([
      expectedPreviewSrc('castle-crush'),
      expectedPreviewSrc('community-what-the-water-keeps'),
    ].sort());

    // Scrolling all cards out clears previews, then scrolling UP cascades bottom -> top.
    await emitIO([
      { target: card('castle-crush'), isIntersecting: false, intersectionRatio: 0 },
      { target: card('community-what-the-water-keeps'), isIntersecting: false, intersectionRatio: 0 },
    ]);
    expect(playingSrcs()).toHaveLength(0);

    scroller.scrollTop = 600;
    scroller.dispatchEvent(new Event('scroll'));
    scroller.scrollTop = 200;
    scroller.dispatchEvent(new Event('scroll'));

    vi.spyOn(card('castle-crush'), 'getBoundingClientRect').mockReturnValue({ top: 40, left: 0 } as DOMRect);
    vi.spyOn(card('catch-goose-3d'), 'getBoundingClientRect').mockReturnValue({ top: 380, left: 0 } as DOMRect);

    await emitIO([
      { target: card('castle-crush'), isIntersecting: true, intersectionRatio: 0.9, boundingClientRect: { top: 40, left: 0 } },
      { target: card('catch-goose-3d'), isIntersecting: true, intersectionRatio: 0.9, boundingClientRect: { top: 380, left: 0 } },
    ]);
    // Nothing mounts while scroll is still settling.
    await act(async () => vi.advanceTimersByTime(VIEWPORT_PREVIEW_SCROLL_SETTLE_MS + VIEWPORT_AFTER_SCROLL_DELAY_MS - 50));
    expect(playingSrcs()).toHaveLength(0);

    // After settle + post-scroll lead delay, the bottom card ignites FIRST when scrolling upward!
    await act(async () => vi.advanceTimersByTime(80));
    expect(playingSrcs()).toEqual([expectedPreviewSrc('catch-goose-3d')]);
    await act(async () => vi.advanceTimersByTime(VIEWPORT_STAGGER_STEP_MS));
    expect(playingSrcs().sort()).toEqual([
      expectedPreviewSrc('castle-crush'),
      expectedPreviewSrc('catch-goose-3d'),
    ].sort());

    // Switching the tab to hidden stops all viewport previews.
    hidden.mockReturnValue(true);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(playingSrcs()).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    scroller.remove();
    globalThis.IntersectionObserver = originalIO;
    for (const spy of [play, pause, load, hidden, motion, matches]) spy.mockRestore();
    vi.useRealTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});
