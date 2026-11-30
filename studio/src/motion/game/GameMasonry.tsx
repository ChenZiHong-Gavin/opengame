import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import repositoryMedia from '../../../../repository-media.json';
import { findScrollContainer } from '../../utils/scrollActivity';
import { AssetHoverVideo } from '../AssetHoverVideo';

const previewDirectory = 'library/game-previews/';
const hostedPreviews = new Map(repositoryMedia.files.filter(file => file.path.startsWith(previewDirectory)).map(file => [file.path, file.url]));
const draftPreviews = import.meta.env.DEV
  ? new Set(Object.keys(import.meta.glob('../../../../library/game-previews/*.mp4')))
  : undefined;

function gamePreviewUrl(id: string) {
  const filename = `${id}.mp4`;
  const path = previewDirectory + filename;
  return hostedPreviews.get(path) ?? (draftPreviews?.has(`../../../../${path}`) ? `/game-preview-drafts/${filename}` : undefined);
}

function gameCardAt(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-game-preview-id]') : null;
}

/** Spreads portrait games through the list (one after every two landscape games) so both orientations show up together. */
export function interleavePortrait(list: GameCard[]): GameCard[] {
  const portrait = list.filter(game => game.orientation === 'portrait');
  const others = list.filter(game => game.orientation !== 'portrait');
  if (!portrait.length || !others.length) return list;
  const mixed: GameCard[] = [];
  others.forEach((game, index) => {
    mixed.push(game);
    if (index % 2 === 1 && portrait.length) mixed.push(portrait.shift()!);
  });
  return [...mixed, ...portrait];
}

function getCoverAspectRatio(game: GameCard) {
  return game.orientation === 'portrait' ? 3 / 4 : 16 / 9;
}

export const VIEWPORT_AUTOPLAY_DELAY_MS = 650;
export const VIEWPORT_AFTER_SCROLL_DELAY_MS = 300;
export const VIEWPORT_STAGGER_STEP_MS = 60;
/** Snappier than the global 160ms scrollActivity settle so post-scroll preview waves start without feeling sluggish. */
export const VIEWPORT_PREVIEW_SCROLL_SETTLE_MS = 90;
export const HOVER_AUTOPLAY_DELAY_MS = 150;
export const MAX_CONCURRENT_PREVIEWS = 12;

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Places each cover in the shortest column using its declared game orientation. */
export function GameMasonry({
  games,
  render,
  active = true,
  minColumn = 260,
  gap = 12,
  className = 'om-game-masonry',
  columnClassName = 'om-game-masonry-column',
}: {
  games: GameCard[];
  render: (game: GameCard, coverAspectRatio: number, preview: ReactNode) => ReactNode;
  active?: boolean;
  minColumn?: number;
  gap?: number;
  className?: string;
  columnClassName?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hoveredPreviewId, setHoveredPreviewId] = useState<string>();
  const [viewportPreviewIds, setViewportPreviewIds] = useState<string[]>([]);
  const [observeGeneration, setObserveGeneration] = useState(0);
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined);
  const hoveredId = useRef<string | undefined>(undefined);
  const hoverTimer = useRef<number | undefined>(undefined);
  const visibleRatios = useRef<Map<string, number>>(new Map());
  const visibleElements = useRef<Map<string, HTMLElement>>(new Map());
  const readyViewportIds = useRef<Set<string>>(new Set());
  const dwellTimers = useRef<Map<string, number>>(new Map());
  const dwellTargetTimes = useRef<Map<string, number>>(new Map());
  const scrollSettleTimer = useRef<number | undefined>(undefined);
  const scrollDirection = useRef<'down' | 'up'>('down');
  const lastScrollTop = useRef(0);

  const clearDwellTimer = useCallback((id: string) => {
    const timer = dwellTimers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      dwellTimers.current.delete(id);
    }
    dwellTargetTimes.current.delete(id);
  }, []);

  const clearPendingDwellTimers = useCallback(() => {
    for (const timer of dwellTimers.current.values()) window.clearTimeout(timer);
    dwellTimers.current.clear();
    dwellTargetTimes.current.clear();
  }, []);

  const clearAllViewportPreviews = useCallback(() => {
    window.clearTimeout(scrollSettleTimer.current);
    scrollSettleTimer.current = undefined;
    clearPendingDwellTimers();
    readyViewportIds.current.clear();
    visibleRatios.current.clear();
    visibleElements.current.clear();
    setViewportPreviewIds(prev => (prev.length ? [] : prev));
  }, [clearPendingDwellTimers]);

  const syncViewportPreviews = useCallback(() => {
    if (!active || document.hidden || reducedMotion()) {
      setViewportPreviewIds(prev => (prev.length ? [] : prev));
      return;
    }
    const ordered = [...readyViewportIds.current]
      .filter(id => (visibleRatios.current.get(id) ?? 0) >= 0.15 && Boolean(gamePreviewUrl(id)))
      .sort((a, b) => (visibleRatios.current.get(b) ?? 0) - (visibleRatios.current.get(a) ?? 0))
      .slice(0, MAX_CONCURRENT_PREVIEWS);
    setViewportPreviewIds(prev => (
      prev.length === ordered.length && prev.every((id, idx) => id === ordered[idx]) ? prev : ordered
    ));
  }, [active]);

  const stopPreview = useCallback(() => {
    hoveredId.current = undefined;
    window.clearTimeout(hoverTimer.current);
    setHoveredPreviewId(undefined);
  }, []);
  const resetHover = useCallback(() => {
    pointer.current = undefined;
    stopPreview();
  }, [stopPreview]);

  const syncHoveredCard = useCallback((card: HTMLElement | null) => {
    const id = card && box.current?.contains(card) ? card.dataset.gamePreviewId : undefined;
    if (id === hoveredId.current) return;
    stopPreview();
    if (!active || !id || !gamePreviewUrl(id) || document.hidden || reducedMotion()) return;
    hoveredId.current = id;
    hoverTimer.current = window.setTimeout(() => {
      if (box.current?.contains(card)) setHoveredPreviewId(id);
    }, HOVER_AUTOPLAY_DELAY_MS);
  }, [active, stopPreview]);

  const rememberPointer = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return false;
    pointer.current = { x: event.clientX, y: event.clientY };
    return true;
  };

  useEffect(() => {
    if (!active) {
      resetHover();
      clearAllViewportPreviews();
      return;
    }
    let scrollFrame: number | undefined;
    const checkAfterScroll = () => {
      if (scrollFrame !== undefined || !pointer.current) return;
      // Scrolling can move cards under a stationary pointer without a pointer event.
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = undefined;
        const position = pointer.current;
        if (position) syncHoveredCard(gameCardAt(document.elementFromPoint(position.x, position.y)));
      });
    };
    const handleVisibility = () => {
      if (document.hidden) {
        resetHover();
        clearAllViewportPreviews();
      } else {
        setObserveGeneration(gen => gen + 1);
      }
    };
    const handleBlur = () => {
      resetHover();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('scroll', checkAfterScroll, true);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.clearTimeout(hoverTimer.current);
      if (scrollFrame !== undefined) window.cancelAnimationFrame(scrollFrame);
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('scroll', checkAfterScroll, true);
      window.removeEventListener('blur', handleBlur);
    };
  }, [active, clearAllViewportPreviews, resetHover, syncHoveredCard, syncViewportPreviews]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      const next = element.clientWidth;
      if (next > 0) setWidth(prev => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.width ?? element.clientWidth;
      if (next > 0) setWidth(prev => (prev === next ? prev : next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const count = Math.max(1, Math.floor(((width || minColumn * 2) + gap) / (minColumn + gap)));
  const columns = useMemo(() => {
    const column = width ? (width - gap * (count - 1)) / count : minColumn;
    const lists: GameCard[][] = Array.from({ length: count }, () => []);
    const heights = Array(count).fill(0) as number[];
    for (const game of games) {
      const shortest = heights.indexOf(Math.min(...heights));
      lists[shortest].push(game);
      heights[shortest] += column / getCoverAspectRatio(game) + gap;
    }
    return lists;
  }, [games, count, width, minColumn, gap]);

  // Observe every visible game card in the viewport: hold off while flick-scrolling,
  // then cascade visible 5s preview clips rapidly along the user's scroll direction
  // (top-to-bottom on load/scroll down, bottom-to-top on scroll up) and release off-screen cards.
  useEffect(() => {
    const container = box.current;
    if (!active || !container || typeof IntersectionObserver === 'undefined') {
      clearAllViewportPreviews();
      return;
    }
    const scrollRoot = findScrollContainer(container);
    const readScrollTop = () => (scrollRoot ? scrollRoot.scrollTop : window.scrollY);
    lastScrollTop.current = readScrollTop();

    const scheduleCascade = (
      candidates: Array<{ id: string; top: number; left: number }>,
      baseDelayMs: number,
    ) => {
      if (!candidates.length || !active || document.hidden || reducedMotion()) return;
      const goingUp = scrollDirection.current === 'up';
      candidates.sort((a, b) => {
        const rowA = Math.round(a.top / 90);
        const rowB = Math.round(b.top / 90);
        if (rowA !== rowB) return goingUp ? rowB - rowA : rowA - rowB;
        return a.left - b.left;
      });

      const now = Date.now();
      let tailTime = 0;
      for (const t of dwellTargetTimes.current.values()) {
        if (t > tailTime) tailTime = t;
      }

      for (const { id } of candidates) {
        const minStart = now + baseDelayMs;
        const targetTime = tailTime > 0 ? Math.max(minStart, tailTime + VIEWPORT_STAGGER_STEP_MS) : minStart;
        tailTime = targetTime;
        const delay = Math.max(0, targetTime - now);
        dwellTargetTimes.current.set(id, targetTime);
        const timer = window.setTimeout(() => {
          dwellTimers.current.delete(id);
          dwellTargetTimes.current.delete(id);
          if ((visibleRatios.current.get(id) ?? 0) >= 0.2 && !document.hidden && !reducedMotion()) {
            readyViewportIds.current.add(id);
            syncViewportPreviews();
          }
        }, delay);
        dwellTimers.current.set(id, timer);
      }
    };

    const trackScroll = () => {
      const next = readScrollTop();
      const delta = next - lastScrollTop.current;
      if (Math.abs(delta) >= 2) {
        scrollDirection.current = delta > 0 ? 'down' : 'up';
        lastScrollTop.current = next;
      }
      // Pause scheduling new cards while momentum-scrolling so fast scrolls never waste bandwidth;
      // once scrolling settles, cascade all resting unstarted cards cleanly in scroll direction.
      clearPendingDwellTimers();
      window.clearTimeout(scrollSettleTimer.current);
      scrollSettleTimer.current = window.setTimeout(() => {
        scrollSettleTimer.current = undefined;
        const resting: Array<{ id: string; top: number; left: number }> = [];
        for (const [id, ratio] of visibleRatios.current.entries()) {
          if (ratio < 0.2 || readyViewportIds.current.has(id) || dwellTimers.current.has(id)) continue;
          const el = visibleElements.current.get(id);
          if (!el || !container.contains(el)) continue;
          const rect = el.getBoundingClientRect();
          resting.push({ id, top: rect.top, left: rect.left });
        }
        scheduleCascade(resting, VIEWPORT_AFTER_SCROLL_DELAY_MS);
      }, VIEWPORT_PREVIEW_SCROLL_SETTLE_MS);
    };
    const scrollTarget: EventTarget = scrollRoot ?? window;
    scrollTarget.addEventListener('scroll', trackScroll, { passive: true });

    const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-game-preview-id]'));
    const validIds = new Set(cards.map(el => el.dataset.gamePreviewId).filter((id): id is string => Boolean(id)));
    for (const id of [...dwellTimers.current.keys()]) {
      if (!validIds.has(id)) clearDwellTimer(id);
    }
    for (const id of [...readyViewportIds.current]) {
      if (!validIds.has(id)) readyViewportIds.current.delete(id);
    }
    for (const id of [...visibleRatios.current.keys()]) {
      if (!validIds.has(id)) {
        visibleRatios.current.delete(id);
        visibleElements.current.delete(id);
      }
    }

    const observer = new IntersectionObserver(entries => {
      if (!active || document.hidden || reducedMotion()) {
        clearAllViewportPreviews();
        return;
      }
      let dirty = false;
      const newlyEntered: Array<{ id: string; top: number; left: number }> = [];
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const id = el.dataset.gamePreviewId;
        if (!id || !gamePreviewUrl(id)) continue;
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.2;
        if (visible) {
          visibleRatios.current.set(id, entry.intersectionRatio);
          visibleElements.current.set(id, el);
          if (!readyViewportIds.current.has(id) && !dwellTimers.current.has(id)) {
            const rect = entry.boundingClientRect ?? el.getBoundingClientRect();
            newlyEntered.push({ id, top: rect.top, left: rect.left });
          } else if (readyViewportIds.current.has(id)) {
            dirty = true;
          }
        } else {
          visibleRatios.current.delete(id);
          visibleElements.current.delete(id);
          clearDwellTimer(id);
          if (readyViewportIds.current.delete(id)) dirty = true;
        }
      }

      // If the user is actively scrolling, defer to scrollSettleTimer so the resting viewport cascades cleanly as one wave.
      if (newlyEntered.length && scrollSettleTimer.current === undefined) {
        scheduleCascade(newlyEntered, VIEWPORT_AUTOPLAY_DELAY_MS);
      }

      if (dirty) syncViewportPreviews();
    }, { root: scrollRoot, threshold: [0, 0.2, 0.5] });

    for (const card of cards) {
      const id = card.dataset.gamePreviewId;
      if (id && gamePreviewUrl(id)) observer.observe(card);
    }

    return () => {
      observer.disconnect();
      scrollTarget.removeEventListener('scroll', trackScroll);
      window.clearTimeout(scrollSettleTimer.current);
      scrollSettleTimer.current = undefined;
    };
  }, [active, columns, observeGeneration, clearAllViewportPreviews, clearDwellTimer, clearPendingDwellTimers, syncViewportPreviews]);

  const activePreviewSet = useMemo(() => {
    const next = new Set<string>();
    if (hoveredPreviewId) next.add(hoveredPreviewId);
    for (const id of viewportPreviewIds) {
      if (next.size >= MAX_CONCURRENT_PREVIEWS) break;
      next.add(id);
    }
    return next;
  }, [hoveredPreviewId, viewportPreviewIds]);

  return (
    <div
      ref={box}
      className={className}
      onPointerOver={event => {
        if (rememberPointer(event)) syncHoveredCard(gameCardAt(event.target));
      }}
      onPointerMove={rememberPointer}
      onPointerOut={event => {
        if (event.pointerType === 'touch') return;
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) {
          syncHoveredCard(gameCardAt(next));
        } else {
          resetHover();
        }
      }}
      onPointerCancel={resetHover}
      onClickCapture={resetHover}
    >
      {columns.map((list, index) => (
        <div key={index} className={columnClassName}>
          {list.map(game => {
            const src = active && game.source !== 'mine' && activePreviewSet.has(game.id)
              ? gamePreviewUrl(game.id)
              : undefined;
            return render(game, getCoverAspectRatio(game), src && (
              <AssetHoverVideo
                src={src}
                className="pointer-events-none absolute inset-0 block h-full w-full object-cover"
              />
            ));
          })}
        </div>
      ))}
    </div>
  );
}
