import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Slider } from 'open-design-ui/slider';
import type { GameCard } from '../../../../shared/game-contract';
import { MenuPanel } from '../../components/ui/MenuPanel';
import { Popover } from '../../components/ui/Popover';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  clampVolume,
  postGameAudioState,
  readGameAudioPref,
  writeGameAudioPref,
  type GameAudioPref,
} from './gameAudioPref';
import { gameApi, genreLabels, isTopEarningGame } from './gameCatalog';
import {
  computeSeededLikeBaseline,
  formatFeedLikeCount,
  type FeedTransitionDirection,
} from './gameFeedEngine';
import { OPENGAME_GITHUB_REPOSITORY, readRepositoryStars } from '../githubRepository';
import {
  BLACK_FRIDAY_CAMPAIGN,
  blackFridayActive,
  campaignPricingUrl,
  newCampaignEntryId,
  readBlackFridayCountdown,
  useBlackFridayActive,
} from '../campaignAttribution';
import { routeUpgradeClick } from '../upgradeRouting';
import { useCheckoutReturnRefresh } from '../entitlementAttribution';
import { useAccountSummary } from '../AccountSettings';
import { getMotionSignedIn } from '../trackingContext';
import { send as sendMotionReport } from '../reporting';
import { GameFeedFramePool } from './GameFeedFramePool';
import { useGameStageOverride } from './gameStageOverride';
import { GameFeedNudgeCarousel, type FeedNudgeItem } from './GameFeedNudgeCarousel';
import { GameEarningsNews } from './GameEarningsNews';
import {
  reactionToApiValue,
  resolveEffectiveGameReaction,
  toggleGameReaction,
  type GameReactionValue,
} from './gameReactions';
import './gameFeedStage.css';

const WHEEL_SWITCH_COOLDOWN_MS = 550;
const SWIPE_THRESHOLD_PX = 42;
const LIKE_BURST_DURATION_MS = 760;
const NEXT_TIP_SEEN_KEY = 'om.game-feed.next-tip.v1';
const NUDGE_DISMISSED_SESSION_KEY = 'om.game-feed.nudge-dismissed.v1';
const NUDGE_SHOW_DELAY_MS = 2200;
export const FEED_HIGH_INTENT_PLAY_MS = 15_000;

type LikeBurstParticle = {
  dx: string;
  dy: string;
  rot: string;
  delay: string;
  size: number;
  tone: 'danger' | 'warning' | 'accent';
};

const LIKE_BURST_PARTICLES: readonly LikeBurstParticle[] = [
  { dx: '-28px', dy: '-54px', rot: '-18deg', delay: '0ms', size: 15, tone: 'danger' },
  { dx: '-10px', dy: '-66px', rot: '12deg', delay: '45ms', size: 13, tone: 'warning' },
  { dx: '-42px', dy: '-38px', rot: '-26deg', delay: '90ms', size: 12, tone: 'accent' },
  { dx: '-20px', dy: '-44px', rot: '10deg', delay: '130ms', size: 11, tone: 'danger' },
];

function renderLikeBurstLayer(burstId: number) {
  return (
    <span
      key={burstId}
      className="om-gf-like-burst-layer"
      data-game-like-burst={burstId}
      aria-hidden="true"
    >
      <span className="om-gf-like-ring" />
      <span className="om-gf-like-plus">+1</span>
      {LIKE_BURST_PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="om-gf-like-thumb-particle"
          data-tone={p.tone}
          style={{
            '--om-gf-dx': p.dx,
            '--om-gf-dy': p.dy,
            '--om-gf-rot': p.rot,
            '--om-gf-delay': p.delay,
          } as CSSProperties}
        >
          <RemixIcon name="thumb-up-fill" size={p.size} />
        </span>
      ))}
    </span>
  );
}

// Consume `?info=news` once for the matching game and drop it from the URL so closing the card or
// remounting the stage never reopens it, and a missing game never transfers it to another title.
function consumeNewsDeepLink(gameId: string): boolean {
  if (typeof location === 'undefined') return false;
  const url = new URL(location.href);
  if (url.searchParams.get('info') !== 'news') return false;
  const requested = url.searchParams.get('game');
  if (requested && requested !== gameId) return false;
  url.searchParams.delete('info');
  try {
    history.replaceState(history.state, '', url);
  } catch {
    /* The open card still works when history cannot be rewritten. */
  }
  return true;
}

function readBoolStorage(key: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeBoolStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, '1');
  } catch {
    /* ignore storage errors */
  }
}

function readSessionBool(key: string): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeSessionBool(key: string): void {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, '1');
  } catch {
    /* ignore */
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export interface GameFeedStageProps {
  game: GameCard;
  nextGame?: GameCard | null;
  nextGames?: readonly GameCard[];
  previousGame?: GameCard | null;
  canGoPrevious?: boolean;
  totalPoolCount: number;
  transitionDirection: FeedTransitionDirection;
  cycledNotice?: boolean;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  bridgeToken?: string;
  onActiveFrameLoad?: () => void;
  canRemix: boolean;
  reloadKey?: number;
  useWarmFramePool?: boolean;
  viewportOverride?: 'desktop' | 'tablet' | 'mobile';
  audioPref?: GameAudioPref;
  onChangeAudioPref?: (next: GameAudioPref) => void;
  onBackgroundLoadingChange?: (loading: boolean) => void;
  onActivePlayOutcome?: (game: GameCard, outcome: 'success' | 'failure', attemptKey: string) => void;
  extraNudges?: readonly FeedNudgeItem[];
  onPrevious: () => void;
  onNext: () => void;
  onSurpriseMe?: () => void;
  onReplay: () => void;
  /** Remix this game; `area` attributes the click (the rail is `game_detail`). */
  onRemix?: (area?: 'game_detail' | 'game_news') => void;
  onShare?: () => void;
  shareControl?: ReactNode;
  onOpenExternal?: () => void;
  onOpenInGameStudio?: () => void;
  isSignedIn?: boolean;
  onSignIn?: () => void;
  onGameUpdated?: (game: GameCard) => void;
  children?: ReactNode;
}

export function GameFeedStage({
  game,
  nextGame,
  nextGames,
  previousGame,
  canGoPrevious = true,
  totalPoolCount,
  transitionDirection,
  cycledNotice = false,
  iframeRef,
  bridgeToken,
  onActiveFrameLoad,
  canRemix,
  reloadKey,
  useWarmFramePool = false,
  viewportOverride,
  audioPref: controlledAudioPref,
  onChangeAudioPref,
  onBackgroundLoadingChange,
  onActivePlayOutcome,
  extraNudges,
  onPrevious,
  onNext,
  onSurpriseMe,
  onReplay,
  onRemix: onRemixProp,
  onShare,
  shareControl,
  onOpenExternal,
  onOpenInGameStudio,
  isSignedIn: isSignedInProp,
  onSignIn,
  onGameUpdated,
  children,
}: GameFeedStageProps) {
  const { t, locale } = useI18n();
  const override = useGameStageOverride();
  const stageOverride = override?.stage ?? null;
  // A wrapper may give the rail a place of its own (the remix trial puts it right of its panel).
  const placeRail = (rail: ReactNode) => (override?.railTarget ? createPortal(rail, override.railTarget) : rail);
  const onRemix = onRemixProp;
  const reskinControl = override?.reskin ?? null;
  const { account: resolvedAccount } = useAccountSummary({
    eager: isSignedInProp === undefined && getMotionSignedIn() === undefined,
  });
  const isSignedIn = isSignedInProp
    ?? (resolvedAccount ? resolvedAccount.state === 'signed-in' : Boolean(getMotionSignedIn()));
  const stageRootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const poolIframeRef = useRef<HTMLIFrameElement | null>(null);
  const wheelCooldownUntilRef = useRef(0);
  const pointerSwipeRef = useRef<{ id: number; startX: number; startY: number } | null>(null);

  const [internalAudioPref, setInternalAudioPref] = useState<GameAudioPref>(() => readGameAudioPref());
  const audioPref = controlledAudioPref ?? internalAudioPref;
  const isExternalGame = Boolean(game.external);
  const [moreOpen, setMoreOpen] = useState(false);
  // `?info=news` deep-links straight to the earnings news in game info, for the first game only.
  const [newsDeepLink] = useState(() => consumeNewsDeepLink(game.id));
  const [infoOpen, setInfoOpen] = useState(newsDeepLink);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false);
  const fullscreenFallbackTimerRef = useRef<number | null>(null);
  const isFullscreen = nativeFullscreen || fallbackFullscreen;
  const [swipeHint, setSwipeHint] = useState<'next' | 'previous' | null>(null);
  const [likeBurst, setLikeBurst] = useState<{ id: number; surface: 'rail' | 'info' } | null>(null);
  const likeBurstSeqRef = useRef(0);
  const likeBurstTimerRef = useRef<number | null>(null);
  const [showNextTip, setShowNextTip] = useState(() => !readBoolStorage(NEXT_TIP_SEEN_KEY));
  const [nudgeVisible, setNudgeVisible] = useState(false);
  const [nudgeDismissed, setNudgeDismissed] = useState(() =>
    readSessionBool(NUDGE_DISMISSED_SESSION_KEY),
  );
  const [activeNudgeId, setActiveNudgeId] = useState<string | null>(null);
  const [githubStars, setGithubStars] = useState<number | null>(null);
  const initialGameIdRef = useRef<string>(game.id);
  const [highIntentReached, setHighIntentReached] = useState(false);
  const bfWindowActive = useBlackFridayActive();
  const [bfExpired, setBfExpired] = useState(false);
  const [bfCountdown, setBfCountdown] = useState(() => readBlackFridayCountdown());
  const [bfEntryId, setBfEntryId] = useState(newCampaignEntryId);
  const markCheckoutReturn = useCheckoutReturnRefresh('creative_studio', 'bf_banner', {
    studioId: 'game',
    modality: 'all',
  });
  const [activeBackgroundLoading, setActiveBackgroundLoading] = useState(false);
  const [activeLoaded, setActiveLoaded] = useState(!useWarmFramePool);
  const [localReloadById, setLocalReloadById] = useState<Record<string, number>>({});
  const prevReloadKeyRef = useRef(reloadKey);

  useEffect(() => {
    if (!useWarmFramePool) {
      setActiveBackgroundLoading(false);
      setActiveLoaded(true);
    }
  }, [useWarmFramePool]);

  useEffect(() => {
    onBackgroundLoadingChange?.(useWarmFramePool && activeBackgroundLoading);
  }, [activeBackgroundLoading, onBackgroundLoadingChange, useWarmFramePool]);

  useEffect(() => () => {
    onBackgroundLoadingChange?.(false);
  }, [onBackgroundLoadingChange]);

  useEffect(() => {
    if (reloadKey !== undefined && reloadKey !== prevReloadKeyRef.current) {
      prevReloadKeyRef.current = reloadKey;
      setLocalReloadById(prev => ({ ...prev, [game.id]: (prev[game.id] ?? 0) + 1 }));
    }
  }, [game.id, reloadKey]);

  const syncedPoolIframeRef = useMemo(
    () => ({
      get current() {
        return poolIframeRef.current;
      },
      set current(el: HTMLIFrameElement | null) {
        poolIframeRef.current = el;
        if (iframeRef && 'current' in iframeRef) {
          (iframeRef as { current: HTMLIFrameElement | null }).current = el;
        }
      },
    }),
    [iframeRef],
  );

  const [reaction, setReaction] = useState<GameReactionValue>(() =>
    resolveEffectiveGameReaction(game),
  );
  const currentGameIdRef = useRef<string>(game.id);
  const [initialGameId] = useState(game.id);

  const clearLikeBurstTimer = useCallback(() => {
    if (likeBurstTimerRef.current !== null) {
      window.clearTimeout(likeBurstTimerRef.current);
      likeBurstTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearLikeBurstTimer, [clearLikeBurstTimer]);

  useEffect(() => {
    const resolved = resolveEffectiveGameReaction(game);
    setReaction(resolved);
    if (currentGameIdRef.current !== game.id) {
      currentGameIdRef.current = game.id;
      if (game.id !== initialGameIdRef.current) {
        setHighIntentReached(true);
      }
      clearLikeBurstTimer();
      setLikeBurst(null);
      setMoreOpen(false);
      setInfoOpen(false);
    }
  }, [clearLikeBurstTimer, game.id, game.reaction]);

  // Read cached or live GitHub stars for the system nudge carousel.
  useEffect(() => {
    let cancelled = false;
    void readRepositoryStars().then(value => {
      if (!cancelled && value !== null) setGithubStars(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const readyForNudge = !useWarmFramePool || activeLoaded;

  // Reveal bottom-right system nudge carousel only after the active game is loaded and settled.
  useEffect(() => {
    if (nudgeDismissed || !readyForNudge) {
      setNudgeVisible(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setNudgeVisible(true);
    }, NUDGE_SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [nudgeDismissed, readyForNudge]);

  // Unlock high-intent conversion nudges after sustained play in the feed.
  useEffect(() => {
    if (highIntentReached || !readyForNudge) return;
    const timer = window.setTimeout(() => {
      setHighIntentReached(true);
    }, FEED_HIGH_INTENT_PLAY_MS);
    return () => window.clearTimeout(timer);
  }, [highIntentReached, readyForNudge]);

  useEffect(() => {
    if (bfWindowActive) setBfExpired(false);
  }, [bfWindowActive]);

  // Sync Web Audio / media volume & mute state with embedded iframe bridge (legacy non-pool slot).
  useEffect(() => {
    if (useWarmFramePool) return;
    postGameAudioState(iframeRef.current, audioPref);
  }, [audioPref, game.id, iframeRef, useWarmFramePool]);

  useEffect(() => {
    if (useWarmFramePool) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'vela:game-audio-ready') {
        postGameAudioState(iframeRef.current, audioPref);
      }
    };
    window.addEventListener('message', onMessage);
    const syncTimer = window.setTimeout(() => {
      postGameAudioState(iframeRef.current, audioPref);
    }, 350);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(syncTimer);
    };
  }, [audioPref, game.id, iframeRef, useWarmFramePool]);

  useEffect(() => {
    const onFullscreenChange = () => {
      const activeEl = document.fullscreenElement;
      const matched = Boolean(
        activeEl
        && (activeEl === viewportRef.current || activeEl === stageRootRef.current),
      );
      if (matched) {
        if (fullscreenFallbackTimerRef.current !== null) {
          window.clearTimeout(fullscreenFallbackTimerRef.current);
          fullscreenFallbackTimerRef.current = null;
        }
        setNativeFullscreen(true);
        setFallbackFullscreen(false);
      } else {
        setNativeFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (fullscreenFallbackTimerRef.current !== null) {
        window.clearTimeout(fullscreenFallbackTimerRef.current);
        fullscreenFallbackTimerRef.current = null;
      }
    };
  }, []);

  const dismissNextTip = useCallback(() => {
    setShowNextTip(false);
    writeBoolStorage(NEXT_TIP_SEEN_KEY);
  }, []);

  const triggerNext = useCallback(() => {
    dismissNextTip();
    setHighIntentReached(true);
    onNext();
  }, [dismissNextTip, onNext]);

  const triggerPrevious = useCallback(() => {
    if (!canGoPrevious) return;
    dismissNextTip();
    setHighIntentReached(true);
    onPrevious();
  }, [canGoPrevious, dismissNextTip, onPrevious]);

  const applyAudio = useCallback((next: GameAudioPref) => {
    const normalized: GameAudioPref = {
      muted: Boolean(next.muted) || next.volume <= 0,
      volume: clampVolume(next.volume),
    };
    if (onChangeAudioPref) {
      onChangeAudioPref(normalized);
    } else {
      setInternalAudioPref(normalized);
      writeGameAudioPref(normalized);
    }
  }, [onChangeAudioPref]);

  const toggleMute = useCallback(() => {
    if (isExternalGame) return;
    const prev = audioPref;
    const next: GameAudioPref = prev.muted
      ? { muted: false, volume: prev.volume > 0 ? prev.volume : 0.7 }
      : { muted: true, volume: prev.volume };
    applyAudio(next);
  }, [applyAudio, audioPref, isExternalGame]);

  // Game-safe shortcuts: Alt+ArrowUp / Alt+ArrowDown / Alt+M + Escape for overlays.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (infoOpen) {
          event.stopPropagation();
          setInfoOpen(false);
          return;
        }
        if (moreOpen) {
          event.stopPropagation();
          setMoreOpen(false);
          return;
        }
        if (fallbackFullscreen) {
          event.stopPropagation();
          setFallbackFullscreen(false);
          return;
        }
      }
      if (isEditableElement(event.target)) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          triggerNext();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          triggerPrevious();
        } else if (event.key.toLowerCase() === 'm') {
          event.preventDefault();
          toggleMute();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fallbackFullscreen, infoOpen, moreOpen, toggleMute, triggerNext, triggerPrevious]);

  const handleReact = useCallback(
    (target: 'like' | 'dislike', surface: 'rail' | 'info' = 'rail') => {
      const next = toggleGameReaction(game.id, target, reaction);
      setReaction(next);
      clearLikeBurstTimer();
      if (next === 'like') {
        likeBurstSeqRef.current += 1;
        setLikeBurst({ id: likeBurstSeqRef.current, surface });
        likeBurstTimerRef.current = window.setTimeout(() => {
          likeBurstTimerRef.current = null;
          setLikeBurst(null);
        }, LIKE_BURST_DURATION_MS);
      } else {
        setLikeBurst(null);
      }
      if (game.source !== 'community') {
        void gameApi
          .react(game.id, reactionToApiValue(next))
          .then(updated => {
            onGameUpdated?.(updated);
          })
          .catch(() => {
            /* localStorage persistence already succeeded offline */
          });
      }
    },
    [clearLikeBurstTimer, game.id, game.source, onGameUpdated, reaction],
  );

  const handleToggleFullscreen = useCallback(() => {
    if (fullscreenFallbackTimerRef.current !== null) {
      window.clearTimeout(fullscreenFallbackTimerRef.current);
      fullscreenFallbackTimerRef.current = null;
    }
    const activeFs = document.fullscreenElement;
    if (
      nativeFullscreen
      || (activeFs && (activeFs === viewportRef.current || activeFs === stageRootRef.current))
    ) {
      void document.exitFullscreen?.();
      setFallbackFullscreen(false);
      return;
    }
    if (fallbackFullscreen) {
      setFallbackFullscreen(false);
      return;
    }
    const target = viewportRef.current ?? stageRootRef.current;
    if (
      target
      && typeof target.requestFullscreen === 'function'
      && document.fullscreenEnabled !== false
    ) {
      try {
        Promise.resolve(target.requestFullscreen()).catch(() => {
          setFallbackFullscreen(true);
        });
      } catch {
        setFallbackFullscreen(true);
        return;
      }
      fullscreenFallbackTimerRef.current = window.setTimeout(() => {
        fullscreenFallbackTimerRef.current = null;
        const currentFs = document.fullscreenElement;
        if (currentFs !== target && currentFs !== stageRootRef.current) {
          setFallbackFullscreen(true);
        }
      }, 120);
      return;
    }
    setFallbackFullscreen(true);
  }, [fallbackFullscreen, nativeFullscreen]);

  const handleWheelSwitch = useCallback(
    (event: ReactWheelEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.om-gf-info-card, .om-gf-more-menu')) return;
      // A rail moved out to a scrolling slot (short window) scrolls itself instead of switching games.
      const slot = target?.closest<HTMLElement>('.om-remix-rail-slot');
      if (slot && slot.scrollHeight > slot.clientHeight) return;
      if (Math.abs(event.deltaY) < 30 || Math.abs(event.deltaY) < Math.abs(event.deltaX)) {
        return;
      }
      const now = Date.now();
      if (now < wheelCooldownUntilRef.current) return;
      if (event.deltaY < 0 && !canGoPrevious) return;
      wheelCooldownUntilRef.current = now + WHEEL_SWITCH_COOLDOWN_MS;
      if (event.deltaY > 0) triggerNext();
      else triggerPrevious();
    },
    [canGoPrevious, triggerNext, triggerPrevious],
  );

  // Touch & pointer swipe on rail/dock/swipe-strip (never hijacks game canvas pointer input).
  const onSwipePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') return;
    pointerSwipeRef.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  };

  const onSwipePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = pointerSwipeRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dy) >= 20 && Math.abs(dy) > Math.abs(dx) * 1.2) {
      if (dy < 0) setSwipeHint('next');
      else setSwipeHint(canGoPrevious ? 'previous' : null);
    } else {
      setSwipeHint(null);
    }
  };

  const onSwipePointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = pointerSwipeRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    pointerSwipeRef.current = null;
    setSwipeHint(null);
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dy) >= SWIPE_THRESHOLD_PX && Math.abs(dy) > Math.abs(dx) * 1.2) {
      if (dy < 0) triggerNext();
      else triggerPrevious();
    }
  };

  const localizedTitle = game.i18n?.[locale]?.title || game.title;
  const localizedDesc = game.i18n?.[locale]?.description || game.description;
  const localizedControls = game.i18n?.[locale]?.controls || game.controls;
  const isLiked = reaction === 'like';
  const isDisliked = reaction === 'dislike';
  const seededBaseline = useMemo(
    () => computeSeededLikeBaseline(game),
    [game.id, game.likes, game.plays, game.source, game.tags],
  );
  const serverLiked = game.reaction === 1 ? 1 : 0;
  const likeDelta = (isLiked ? 1 : 0) - serverLiked;
  const displayLikes = Math.max(0, seededBaseline + (game.likes || 0) + likeDelta);
  const formattedLikes = formatFeedLikeCount(displayLikes, locale);
  const volumePct = audioPref.muted ? 0 : Math.round(clampVolume(audioPref.volume) * 100);
  const audioIcon =
    audioPref.muted || volumePct === 0
      ? 'volume-mute-line'
      : volumePct < 50
        ? 'volume-down-line'
        : 'volume-up-line';

  const githubStarsLabel = githubStars === null
    ? undefined
    : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(githubStars);

  const carouselVisible =
    nudgeVisible
    && !nudgeDismissed
    && !infoOpen
    && !isFullscreen
    && !activeBackgroundLoading
    && readyForNudge;

  const bfActive = bfWindowActive && !bfExpired && blackFridayActive();

  useEffect(() => {
    if (!carouselVisible || !highIntentReached || !bfActive) return;
    let timer: number | undefined;
    const stopTimer = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const tick = () => {
      if (document.hidden) {
        stopTimer();
        return;
      }
      if (!blackFridayActive()) {
        stopTimer();
        setBfExpired(true);
        return;
      }
      setBfCountdown(readBlackFridayCountdown());
      if (timer === undefined) {
        timer = window.setInterval(tick, 1000);
      }
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      stopTimer();
      document.removeEventListener('visibilitychange', tick);
    };
  }, [bfActive, carouselVisible, highIntentReached]);

  const bfPricingHref = useMemo(
    () => campaignPricingUrl(locale, 'openmotion_bf_banner', bfEntryId, { studioId: 'game', modality: 'all' }),
    [bfEntryId, locale],
  );

  const handleBlackFridayClick = useCallback((event: ReactMouseEvent<HTMLAnchorElement>) => {
    const clickedEntryId = bfEntryId;
    markCheckoutReturn(clickedEntryId);
    const interactionMethod = event.detail === 0 ? 'keyboard' as const : 'pointer' as const;
    event.currentTarget.href = campaignPricingUrl(locale, 'openmotion_bf_banner', clickedEntryId, {
      studioId: 'game',
      modality: 'all',
    });
    routeUpgradeClick(event, 'openmotion_bf_banner', clickedEntryId, {
      context: { studioId: 'game', modality: 'all' },
      report: destination => sendMotionReport('ui_click', {
        page_name: 'creative_studio',
        area: 'campaign_banner',
        element: 'claim_offer',
        campaign_id: BLACK_FRIDAY_CAMPAIGN,
        hook_id: 'bf_banner',
        entry_id: clickedEntryId,
        destination,
        studio_id: 'game',
        modality: 'all',
        interaction_method: interactionMethod,
      }),
    });
    window.setTimeout(() => setBfEntryId(newCampaignEntryId()), 0);
  }, [bfEntryId, locale, markCheckoutReturn]);

  const nudgeItems = useMemo<FeedNudgeItem[]>(() => {
    const list: FeedNudgeItem[] = [];
    if (highIntentReached) {
      if (game.source !== 'mine') {
        if (canRemix && onRemix) {
          list.push({
            id: 'remix-convert',
            icon: 'sparkling-fill',
            label: t(isSignedIn ? '1-Click Remix' : '1-Click Remix & Sign In'),
            badge: t('Remix', undefined, 'game'),
            tone: 'accent',
            onAction: onRemix,
          });
        } else if (!isSignedIn && onSignIn) {
          list.push({
            id: 'remix-convert',
            icon: 'sparkling-fill',
            label: t('Sign in to save & remix'),
            badge: t('Sign in'),
            tone: 'accent',
            onAction: onSignIn,
          });
        }
      }
      if (bfActive) {
        const countdownText = `${bfCountdown.hours}:${bfCountdown.minutes}:${bfCountdown.seconds}`;
        list.push({
          id: 'black-friday',
          icon: 'flashlight-fill',
          label: t('Black Friday 50% Off'),
          badge: countdownText,
          tone: 'campaign',
          href: bfPricingHref,
          onLinkClick: handleBlackFridayClick,
          ariaLabel: t('Black Friday 50% Off · Ends in {time}', { time: countdownText }),
        });
      }
    }
    if (!isLiked) {
      list.push({
        id: 'like',
        icon: 'thumb-up-fill',
        label: t('Enjoying this game?'),
        badge: t('Like'),
        tone: 'like',
        onAction: () => handleReact('like', 'rail'),
      });
    }
    list.push({
      id: 'github',
      icon: 'github',
      label: t('Star us on GitHub'),
      badge: githubStarsLabel,
      tone: 'github',
      href: OPENGAME_GITHUB_REPOSITORY,
    });
    if (extraNudges?.length) {
      list.push(...extraNudges);
    }
    return list;
  }, [
    bfActive,
    bfCountdown.hours,
    bfCountdown.minutes,
    bfCountdown.seconds,
    bfPricingHref,
    canRemix,
    extraNudges,
    game.source,
    githubStarsLabel,
    handleBlackFridayClick,
    handleReact,
    highIntentReached,
    isLiked,
    isSignedIn,
    onRemix,
    onSignIn,
    t,
  ]);

  const legacyOrientation =
    viewportOverride === 'tablet'
      ? 'tablet'
      : viewportOverride === 'mobile' || game.orientation === 'portrait'
        ? 'portrait'
        : 'landscape';

  const isLikeNudgeActive = carouselVisible && activeNudgeId === 'like' && !isLiked;
  const isRemixNudgeActive = carouselVisible && activeNudgeId === 'remix-convert';

  return (
    <div className="om-gf-anchor">
      <div
        className="om-gf-container"
        data-fallback-fullscreen={fallbackFullscreen || undefined}
      >
        <div
          ref={stageRootRef}
          className="om-gf-shell"
          data-game-feed-stage
          data-game-id={game.id}
          data-fullscreen={isFullscreen || undefined}
          onWheel={handleWheelSwitch}
        >
      <div ref={viewportRef} className="om-gf-viewport">
        {isFullscreen && (
          <Button
            variant="plain"
            type="button"
            className="om-gf-fs-exit"
            aria-label={t('Exit full screen')}
            onClick={handleToggleFullscreen}
          >
            <RemixIcon name="fullscreen-exit-line" size={14} />
            <span>{t('Exit full screen')}</span>
          </Button>
        )}

        {cycledNotice && (
          <div className="om-gf-top-pill" role="status" aria-live="polite">
            <RemixIcon name="sparkling-fill" size={12} />
            <span>{t('New shuffled round')}</span>
          </div>
        )}

        {swipeHint && (
          <div className="om-gf-swipe-hint-pill" aria-live="polite">
            <RemixIcon
              name="arrow-down-s-line"
              size={14}
              className={swipeHint === 'previous' ? 'om-gf-chevron-up' : undefined}
            />
            <span>
              {t(swipeHint === 'next' ? 'Release for next game' : 'Release for previous game')}
            </span>
          </div>
        )}

        <div className="om-gf-stage-area">
          {stageOverride ? (
            <div
              className="om-gf-frame-card"
              data-orientation={game.orientation ?? 'landscape'}
              data-slot-state="active"
              data-stage-override
            >
              {stageOverride}
            </div>
          ) : useWarmFramePool ? (
            <GameFeedFramePool
              activeGame={game}
              nextGame={nextGame}
              nextGames={nextGames}
              previousGame={previousGame}
              transitionDirection={transitionDirection}
              audioPref={audioPref}
              reloadEpochById={localReloadById}
              viewportOverride={viewportOverride}
              activeIframeRef={syncedPoolIframeRef}
              bridgeToken={bridgeToken}
              onActiveFrameLoad={onActiveFrameLoad}
              onNext={triggerNext}
              onActiveBackgroundLoadingChange={setActiveBackgroundLoading}
              onActiveLoadedChange={setActiveLoaded}
              onActivePlayOutcome={onActivePlayOutcome}
            />
          ) : (
            <div
              key={game.id}
              className="om-gf-frame-card"
              data-orientation={legacyOrientation}
              data-slot-state="active"
              data-entering={transitionDirection ?? undefined}
            >
              {children}
            </div>
          )}
        </div>

        {/* Non-blocking bottom edge strip for quick mobile touch swipe without interfering with canvas */}
        <div
          className="om-gf-swipe-strip"
          aria-hidden="true"
          onPointerDown={onSwipePointerDown}
          onPointerMove={onSwipePointerMove}
          onPointerUp={onSwipePointerEnd}
          onPointerCancel={onSwipePointerEnd}
        />

        {showNextTip && (
          <Button
            variant="plain"
            type="button"
            className="om-gf-stage-tip"
            data-kind="next"
            onClick={triggerNext}
          >
            <RemixIcon name="arrow-down-s-line" size={14} />
            <span>{t('Click or swipe for next game')}</span>
          </Button>
        )}

        <GameFeedNudgeCarousel
          items={nudgeItems}
          visible={carouselVisible}
          onActiveChange={item => setActiveNudgeId(item?.id ?? null)}
          onDismiss={() => {
            setNudgeDismissed(true);
            writeSessionBool(NUDGE_DISMISSED_SESSION_KEY);
          }}
        />

        {infoOpen && (
          <section
            className="om-gf-info-card"
            aria-label={t('Game info')}
          >
            <div className="om-gf-info-head">
              <h3 className="om-gf-info-title">{localizedTitle}</h3>
              <IconButton
                variant="plain"
                className="om-gf-info-close"
                aria-label={t('Close')}
                onClick={() => setInfoOpen(false)}
                icon={<RemixIcon name="close-line" size={14} />}
              />
            </div>

            <div className="om-gf-info-badges">
              {isTopEarningGame(game) && (
                <span className="om-gf-info-badge" data-tone="top">
                  <RemixIcon name="sparkling-fill" size={11} />
                  <span>{t('Top earning')}</span>
                </span>
              )}
              <span className="om-gf-info-badge">{t(genreLabels[game.genre])}</span>
              <span className="om-gf-info-badge">
                {t(game.orientation === 'portrait' ? 'Portrait' : 'Landscape')}
              </span>
              <span className="om-gf-info-badge">
                {t('{count} games in library', { count: totalPoolCount })}
              </span>
            </div>

            {localizedDesc && <p className="om-gf-info-desc">{localizedDesc}</p>}

            {localizedControls && (
              <div>
                <div className="om-gf-info-controls-label">{t('Controls')}</div>
                <p className="om-gf-info-controls">{localizedControls}</p>
              </div>
            )}

            <GameEarningsNews
              game={game}
              focusOnMount={newsDeepLink && game.id === initialGameId}
              onRemix={canRemix && onRemix ? () => onRemix('game_news') : undefined}
            />

            {isExternalGame ? (
              <div className="om-gf-audio-external" role="note">
                <RemixIcon name="volume-up-line" size={14} />
                <span>{t('External game audio is controlled in-game or in your browser tab.')}</span>
              </div>
            ) : (
              <div className="om-gf-audio-row">
                <IconButton
                  variant="plain"
                  className="om-gf-audio-mute"
                  aria-label={t(audioPref.muted ? 'Unmute' : 'Mute')}
                  aria-pressed={audioPref.muted}
                  onClick={toggleMute}
                  icon={<RemixIcon name={audioIcon} size={15} />}
                />
                <Slider
                  label={t('Audio volume')}
                  className="om-gf-audio-slider"
                  value={volumePct}
                  min={0}
                  max={100}
                  step={5}
                  onPreview={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                  onCommit={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                />
                <span className="om-gf-audio-pct">{volumePct}%</span>
              </div>
            )}

            <div className="om-gf-info-actions">
              <Button
                variant="plain"
                type="button"
                className={`om-gf-info-pill${likeBurst?.surface === 'info' ? ' om-gf-like-bursting' : ''}`}
                data-active={isLiked ? 'like' : undefined}
                aria-pressed={isLiked}
                onClick={() => handleReact('like', 'info')}
              >
                <RemixIcon
                  name={isLiked ? 'thumb-up-fill' : 'thumb-up-line'}
                  size={14}
                  className="om-gf-like-icon"
                />
                <span>{t(isLiked ? 'Liked' : 'Like')}</span>
                <span
                  className="om-gf-info-pill-count"
                  data-bouncing={likeBurst ? 'true' : undefined}
                >
                  {formattedLikes}
                </span>
                {likeBurst?.surface === 'info' && renderLikeBurstLayer(likeBurst.id)}
              </Button>
              <Button
                variant="plain"
                type="button"
                className="om-gf-info-pill"
                data-active={isDisliked ? 'dislike' : undefined}
                aria-pressed={isDisliked}
                onClick={() => handleReact('dislike', 'info')}
              >
                <RemixIcon name={isDisliked ? 'thumb-down-fill' : 'thumb-down-line'} size={14} />
                <span>{t(isDisliked ? 'Disliked' : 'Dislike')}</span>
              </Button>
            </div>

            {game.external?.postUrl && (
              <a
                className="om-gf-info-author"
                href={game.external.postUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <RemixIcon name="external-link-line" size={12} />
                <span>{t('Original author · {author}', { author: game.external.author })}</span>
              </a>
            )}
          </section>
        )}
      </div>

      {placeRail(
      <aside
        className="om-gf-rail"
        data-share-popover={Boolean(shareControl) || undefined}
        aria-label={t('Game feed controls')}
        onPointerDown={onSwipePointerDown}
        onPointerMove={onSwipePointerMove}
        onPointerUp={onSwipePointerEnd}
        onPointerCancel={onSwipePointerEnd}
      >
        <span className="om-gf-drag-handle" aria-hidden="true" />

        <div className="om-gf-nav-group">
          <div className="om-gf-rail-item" data-action="previous">
            <Tooltip label={`${t('Previous game')} (Alt+↑)`} side="left">
              <IconButton
                variant="plain"
                className="om-gf-action-btn"
                aria-label={t('Previous game')}
                disabled={!canGoPrevious}
                onClick={triggerPrevious}
                icon={<RemixIcon name="arrow-down-s-line" size={18} className="om-gf-chevron-up" />}
              />
            </Tooltip>
          </div>

          <div className="om-gf-rail-item" data-action="next">
            <Tooltip label={`${t('Next game')} (Alt+↓)`} side="left">
              <IconButton
                variant="plain"
                className="om-gf-action-btn"
                aria-label={t('Next game')}
                onClick={triggerNext}
                icon={<RemixIcon name="arrow-down-s-line" size={18} />}
              />
            </Tooltip>
          </div>

          {onSurpriseMe && (
            <div className="om-gf-rail-item" data-action="surprise">
              <Tooltip label={t('Surprise me', undefined, 'game')} side="left">
                <IconButton
                  variant="plain"
                  className="om-gf-action-btn"
                  aria-label={t('Surprise me', undefined, 'game')}
                  onClick={onSurpriseMe}
                  icon={<RemixIcon name="gamepad-line" size={18} />}
                />
              </Tooltip>
            </div>
          )}
        </div>

        <span className="om-gf-rail-divider" aria-hidden="true" />

        <div className="om-gf-social-group">
          <div className="om-gf-rail-item" data-action="like">
            <Tooltip label={t(isLiked ? 'Liked' : 'Like')} side="left">
              <Button
                variant="plain"
                type="button"
                className={`om-gf-action-btn${likeBurst?.surface === 'rail' ? ' om-gf-like-bursting' : ''}`}
                data-variant="like"
                data-liked={isLiked || undefined}
                data-nudging={isLikeNudgeActive ? 'true' : undefined}
                aria-label={t(isLiked ? 'Liked' : 'Like')}
                aria-pressed={isLiked}
                onClick={() => handleReact('like', 'rail')}
              >
                <RemixIcon
                  name={isLiked ? 'thumb-up-fill' : 'thumb-up-line'}
                  size={18}
                  className="om-gf-like-icon"
                />
                <span
                  className="om-gf-dock-inline-label"
                  data-bouncing={likeBurst?.surface === 'rail' ? 'true' : undefined}
                >
                  {formattedLikes}
                </span>
                {likeBurst?.surface === 'rail' && renderLikeBurstLayer(likeBurst.id)}
              </Button>
            </Tooltip>
            <span
              className="om-gf-rail-label"
              data-liked={isLiked || undefined}
              data-bouncing={likeBurst ? 'true' : undefined}
            >
              {formattedLikes}
            </span>
          </div>

          {canRemix && onRemix && (
            <div className="om-gf-rail-item" data-action="remix">
              <Tooltip label={t('Remix', undefined, 'game')} side="left">
                <Button
                  variant="plain"
                  type="button"
                  className="om-gf-action-btn"
                  data-variant="remix"
                  data-nudging={isRemixNudgeActive ? 'true' : undefined}
                  aria-label={t('Remix', undefined, 'game')}
                  onClick={() => onRemix()}
                >
                  <RemixIcon name="sparkling-line" size={17} />
                  <span className="om-gf-dock-inline-label">{t('Remix', undefined, 'game')}</span>
                </Button>
              </Tooltip>
              <span className="om-gf-rail-label">{t('Remix', undefined, 'game')}</span>
            </div>
          )}

          {reskinControl && (
            <div className="om-gf-rail-item" data-action="reskin">
              <Tooltip label={t('1-click reskin')} side="left">
                <Button
                  variant="plain"
                  type="button"
                  className="om-gf-action-btn"
                  data-variant="reskin"
                  data-active={reskinControl.open ? 'true' : undefined}
                  data-testid="feed-rail-reskin"
                  aria-label={t('1-click reskin')}
                  aria-pressed={reskinControl.open}
                  onClick={() => reskinControl.onToggle()}
                >
                  <RemixIcon name="palette-line" size={17} />
                  <span className="om-gf-dock-inline-label">{t('1-click reskin')}</span>
                </Button>
              </Tooltip>
              <span
                className="om-gf-rail-label"
                data-active={reskinControl.open ? 'true' : undefined}
              >
                {t('1-click reskin')}
              </span>
            </div>
          )}

          {(shareControl || onShare) && (
            <div className="om-gf-rail-item" data-action="share">
              {shareControl ?? (
                <Tooltip label={t('Share')} side="left">
                  <IconButton
                    variant="plain"
                    className="om-gf-action-btn"
                    aria-label={t('Share')}
                    onClick={onShare}
                    icon={<RemixIcon name="share-forward-line" size={17} />}
                  />
                </Tooltip>
              )}
              <span className="om-gf-rail-label">{t('Share')}</span>
            </div>
          )}

          <div className="om-gf-rail-item" data-action="more">
            <Popover
              open={moreOpen}
              onOpenChange={setMoreOpen}
              side="left"
              align="end"
              initialFocus={false}
              aria-label={t('More actions')}
              tooltip={t('More actions')}
              renderPanel={<MenuPanel data-menu-layout="custom" />}
              className="motion-positioned-menu om-gf-more-popover"
              trigger={
                <IconButton
                  variant="plain"
                  className="om-gf-action-btn"
                  data-active={moreOpen || undefined}
                  aria-label={t('More actions')}
                  aria-expanded={moreOpen}
                  icon={<RemixIcon name="more-line" size={18} />}
                />
              }
            >
              <div className="om-gf-more-menu" role="menu" aria-label={t('More actions')}>
                {isExternalGame ? (
                  <div className="om-gf-audio-external" role="note">
                    <RemixIcon name="volume-up-line" size={14} />
                    <span>{t('External game audio is controlled in-game or in your browser tab.')}</span>
                  </div>
                ) : (
                  <div className="om-gf-audio-row">
                    <IconButton
                      variant="plain"
                      className="om-gf-audio-mute"
                      aria-label={t(audioPref.muted ? 'Unmute' : 'Mute')}
                      aria-pressed={audioPref.muted}
                      onClick={toggleMute}
                      icon={<RemixIcon name={audioIcon} size={15} />}
                    />
                    <Slider
                      label={t('Audio volume')}
                      className="om-gf-audio-slider"
                      value={volumePct}
                      min={0}
                      max={100}
                      step={5}
                      onPreview={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                      onCommit={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                    />
                    <span className="om-gf-audio-pct">{volumePct}%</span>
                  </div>
                )}

                <div className="om-gf-more-sep" role="separator" />

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  onClick={() => {
                    setMoreOpen(false);
                    if (reloadKey === undefined) {
                      setLocalReloadById(prev => ({ ...prev, [game.id]: (prev[game.id] ?? 0) + 1 }));
                    }
                    onReplay();
                  }}
                >
                  <RemixIcon name="refresh-line" size={15} />
                  <span>{t('Replay')}</span>
                </Button>

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={infoOpen || undefined}
                  onClick={() => {
                    setMoreOpen(false);
                    setInfoOpen(v => !v);
                  }}
                >
                  <RemixIcon name="information-line" size={15} />
                  <span>{t('Game info')}</span>
                </Button>

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={isFullscreen || undefined}
                  onClick={() => {
                    setMoreOpen(false);
                    handleToggleFullscreen();
                  }}
                >
                  <RemixIcon name={isFullscreen ? 'fullscreen-exit-line' : 'fullscreen-line'} size={15} />
                  <span>{t(isFullscreen ? 'Exit full screen' : 'Full screen')}</span>
                </Button>

                {onOpenExternal && (
                  <Button
                    variant="plain"
                    type="button"
                    role="menuitem"
                    className="om-gf-menu-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenExternal();
                    }}
                  >
                    <RemixIcon name="external-link-line" size={15} />
                    <span>{t('Open external')}</span>
                  </Button>
                )}

                {onOpenInGameStudio && (
                  <Button
                    variant="plain"
                    type="button"
                    role="menuitem"
                    className="om-gf-menu-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenInGameStudio();
                    }}
                  >
                    <RemixIcon name="gamepad-line" size={15} />
                    <span>{t('Open in Game Studio')}</span>
                  </Button>
                )}

                {onShare && !shareControl && (
                  <Button
                    variant="plain"
                    type="button"
                    role="menuitem"
                    className="om-gf-menu-item om-gf-menu-item-share"
                    onClick={() => {
                      setMoreOpen(false);
                      onShare();
                    }}
                  >
                    <RemixIcon name="share-forward-line" size={15} />
                    <span>{t('Share')}</span>
                  </Button>
                )}

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={isDisliked || undefined}
                  onClick={() => {
                    handleReact('dislike');
                    setMoreOpen(false);
                  }}
                >
                  <RemixIcon name={isDisliked ? 'thumb-down-fill' : 'thumb-down-line'} size={15} />
                  <span>{t(isDisliked ? 'Disliked' : 'Dislike')}</span>
                </Button>

                {game.external?.postUrl && (
                  <>
                    <div className="om-gf-more-sep" role="separator" />
                    <a
                      role="menuitem"
                      className="om-gf-menu-item"
                      href={game.external.postUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMoreOpen(false)}
                    >
                      <RemixIcon name="external-link-line" size={15} />
                      <span>{t('Original author · {author}', { author: game.external.author })}</span>
                    </a>
                  </>
                )}
              </div>
            </Popover>
            <span className="om-gf-rail-label">{t('More')}</span>
          </div>
        </div>
      </aside>
      )}
        </div>
      </div>
    </div>
  );
}
