import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { GameCard } from '../../../../shared/game-contract';
import { OpenDesignLoadingMark } from '../../components/ui/OpenDesignLoadingMark';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useDeferredIframeSource } from '../../utils/useDeferredIframeSource';
import { warmExternalGameOrigins } from './externalPlayableGames';
import { postGameAudioState, type GameAudioPref } from './gameAudioPref';
import {
  coverUrl,
  fetchGameLoadStatus,
  genreCovers,
  getCachedGameFrameUrl,
  isIsolatedGameFrame,
  resetGameLoad,
  resolveGameFrameUrl,
  type GameLoadStatus,
} from './gameCatalog';
import type { FeedTransitionDirection } from './gameFeedEngine';

const POSTER_PROGRESS_DELAY_MS = 220;
const POSTER_FADE_OUT_MS = 180;
const QUICK_SKIP_DELAY_MS = 3000;
const EXTERNAL_REVEAL_TIMEOUT_MS = 800;
const LOCAL_SLOW_HINT_MS = 5000;
const STALLED_ESCALATION_MS = 8000;
const DOWNLOAD_STALL_GAP_MS = 6000;
const LOAD_STATUS_POLL_MS = 250;
const PROGRESS_TICK_MS = 250;
const LARGE_BUNDLE_THRESHOLD_BYTES = 5 * 1024 * 1024;
const WARM_STAGE_1_FALLBACK_MS = 1200;
const WARM_STAGE_2_DELAY_MS = 450;

export interface GameFeedFramePoolProps {
  activeGame: GameCard;
  nextGame?: GameCard | null;
  nextGames?: readonly GameCard[];
  previousGame?: GameCard | null;
  transitionDirection: FeedTransitionDirection;
  audioPref: GameAudioPref;
  reloadEpochById: Record<string, number>;
  viewportOverride?: 'desktop' | 'tablet' | 'mobile';
  activeIframeRef: MutableRefObject<HTMLIFrameElement | null>;
  bridgeToken?: string;
  onActiveFrameLoad?: () => void;
  onNext?: () => void;
  onActiveBackgroundLoadingChange?: (loading: boolean) => void;
  onActiveLoadedChange?: (loaded: boolean) => void;
  onActivePlayOutcome?: (game: GameCard, outcome: 'success' | 'failure', attemptKey: string) => void;
}

type WarmSlotRole = 'active' | 'next' | 'next2' | 'prev';

interface WarmSlotSpec {
  game: GameCard;
  role: WarmSlotRole;
}

function canPrewarmGame(game: GameCard | null | undefined): game is GameCard {
  if (!game) return false;
  if (game.external || game.source === 'mine') return false;
  return Boolean(game.id && game.playUrl);
}

function buildSlotRawUrl(game: GameCard, reloadEpoch: number, startMuted: boolean, bridgeToken?: string): string {
  if (game.external?.url) return game.external.url;
  const rev = encodeURIComponent(game.updatedAt || String(reloadEpoch));
  const mutedParam = startMuted ? '&audioStartMuted=1' : '';
  const bridgeParam = bridgeToken ? `&omBridge=${encodeURIComponent(bridgeToken)}` : '';
  return `/motion-api/games/${encodeURIComponent(game.id)}/play/index.html?rev=${rev}&r=${reloadEpoch}&gameStartup=1&omViewportGuard=1&audioBridge=1${mutedParam}${bridgeParam}`;
}

function resolveSlotOrientation(
  game: GameCard,
  viewportOverride?: 'desktop' | 'tablet' | 'mobile',
): 'portrait' | 'landscape' | 'tablet' {
  if (viewportOverride === 'tablet') return 'tablet';
  if (viewportOverride === 'mobile') return 'portrait';
  return game.orientation === 'portrait' ? 'portrait' : 'landscape';
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDownloadMeta(status: GameLoadStatus): string {
  if (status.totalBytes <= 0) return '';
  const base = `${formatMegabytes(status.downloadedBytes)} / ${formatMegabytes(status.totalBytes)}`;
  if (status.bytesPerSec <= 0) return base;
  const speed = status.bytesPerSec >= 1024 * 1024
    ? `${(status.bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`
    : `${Math.max(1, Math.round(status.bytesPerSec / 1024))} KB/s`;
  const remainingBytes = Math.max(0, status.totalBytes - status.downloadedBytes);
  if (remainingBytes === 0) return `${base} · ${speed}`;
  const etaSec = Math.max(1, Math.ceil(remainingBytes / status.bytesPerSec));
  return `${base} · ${speed} · ~${etaSec}s`;
}

function extractHostLabel(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return '';
  }
}

interface LoadingPresentation {
  percent: number;
  stageText: string;
  detailMeta: string;
  expectationNote: string;
  effectiveStalled: boolean;
}

function computeLoadingPresentation(params: {
  isExternal: boolean;
  localizedTitle: string;
  externalUrl?: string;
  loadStatus: GameLoadStatus | null;
  elapsedMs: number;
  stalled: boolean;
  downloadAdvancing: boolean;
  t: (key: string) => string;
}): LoadingPresentation {
  const {
    isExternal,
    localizedTitle,
    externalUrl,
    loadStatus,
    elapsedMs,
    stalled,
    downloadAdvancing,
    t,
  } = params;

  if (isExternal) {
    const percent = Math.min(78, Math.max(12, Math.round(12 + 66 * (1 - Math.exp(-elapsedMs / 2500)))));
    return {
      percent,
      stageText: stalled ? t('Taking longer than expected') : t('Loading external game…'),
      detailMeta: extractHostLabel(externalUrl),
      expectationNote: stalled ? t('External site may be slow or unreachable') : '',
      effectiveStalled: stalled,
    };
  }

  if (loadStatus) {
    if (loadStatus.phase === 'downloading' && loadStatus.totalBytes > 0) {
      const percent = Math.max(
        4,
        Math.min(74, Math.round((loadStatus.downloadedBytes / loadStatus.totalBytes) * 74)),
      );
      const effectiveStalled = stalled && !downloadAdvancing;
      return {
        percent,
        stageText: effectiveStalled ? t('Taking longer than expected') : t('Downloading game package…'),
        detailMeta: formatDownloadMeta(loadStatus),
        expectationNote:
          loadStatus.attempt > 1
            ? t('Retrying download…')
            : loadStatus.totalBytes >= LARGE_BUNDLE_THRESHOLD_BYTES
              ? t('First-time download · cached after load')
              : '',
        effectiveStalled,
      };
    }

    if (loadStatus.phase === 'verifying' || loadStatus.phase === 'extracting') {
      return {
        percent: loadStatus.phase === 'verifying' ? 80 : 86,
        stageText: stalled ? t('Taking longer than expected') : t('Preparing game files…'),
        detailMeta: loadStatus.totalBytes > 0 ? formatMegabytes(loadStatus.totalBytes) : '',
        expectationNote:
          loadStatus.totalBytes >= LARGE_BUNDLE_THRESHOLD_BYTES
            ? t('First-time download · cached after load')
            : '',
        effectiveStalled: stalled,
      };
    }

    if (loadStatus.phase === 'ready' || loadStatus.phase === 'cached') {
      const percent = Math.min(95, Math.max(86, Math.round(86 + 9 * (1 - Math.exp(-elapsedMs / 3200)))));
      return {
        percent,
        stageText: stalled ? t('Taking longer than expected') : t('Starting game engine…'),
        detailMeta: `${localizedTitle}`,
        expectationNote: '',
        effectiveStalled: stalled,
      };
    }
  }

  const percent = Math.min(88, Math.max(16, Math.round(16 + 72 * (1 - Math.exp(-elapsedMs / 3500)))));
  const largeExpectation =
    loadStatus && loadStatus.totalBytes >= LARGE_BUNDLE_THRESHOLD_BYTES
      ? t('First-time download · cached after load')
      : '';
  return {
    percent,
    stageText: stalled ? t('Taking longer than expected') : `${localizedTitle} · ${t('Loading…')}`,
    detailMeta: loadStatus && loadStatus.totalBytes > 0 ? formatMegabytes(loadStatus.totalBytes) : '',
    expectationNote: largeExpectation,
    effectiveStalled: stalled,
  };
}

interface GameFeedWarmSlotProps {
  game: GameCard;
  isActive: boolean;
  transitionDirection: FeedTransitionDirection;
  audioPref: GameAudioPref;
  reloadEpoch: number;
  viewportOverride?: 'desktop' | 'tablet' | 'mobile';
  activeIframeRef: MutableRefObject<HTMLIFrameElement | null>;
  bridgeToken?: string;
  onActiveFrameLoad?: () => void;
  onReadyChange?: (gameId: string, ready: boolean) => void;
  onLoadedChange?: (gameId: string, loaded: boolean) => void;
  onPlayOutcome?: (game: GameCard, outcome: 'success' | 'failure', attemptKey: string) => void;
  onDownloadBusyChange?: (gameId: string, busy: boolean) => void;
  onBackgroundLoadingChange?: (gameId: string, loading: boolean) => void;
  onNext?: () => void;
}

function GameFeedWarmSlot({
  game,
  isActive,
  transitionDirection,
  audioPref,
  reloadEpoch,
  viewportOverride,
  activeIframeRef,
  bridgeToken,
  onActiveFrameLoad,
  onReadyChange,
  onLoadedChange,
  onPlayOutcome,
  onDownloadBusyChange,
  onBackgroundLoadingChange,
  onNext,
}: GameFeedWarmSlotProps) {
  const { t, locale } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const startMutedRef = useRef(!isActive);
  const wasActiveRef = useRef(isActive);
  const onActiveFrameLoadRef = useRef(onActiveFrameLoad);
  onActiveFrameLoadRef.current = onActiveFrameLoad;

  const effectiveReloadEpoch = reloadEpoch + retrySeq;
  const rawUrl = useMemo(
    () => buildSlotRawUrl(game, effectiveReloadEpoch, startMutedRef.current, bridgeToken),
    [bridgeToken, effectiveReloadEpoch, game],
  );

  const isLocalServiceGame = !game.external;
  const [resolvedUrl, setResolvedUrl] = useState<string>(() => {
    if (!isLocalServiceGame) return rawUrl;
    return getCachedGameFrameUrl(game.id, rawUrl) ?? '';
  });

  useEffect(() => {
    if (!isLocalServiceGame) {
      setResolvedUrl(rawUrl);
      return;
    }
    const cached = getCachedGameFrameUrl(game.id, rawUrl);
    if (cached) {
      setResolvedUrl(cached);
      return;
    }
    let live = true;
    void resolveGameFrameUrl(game.id, rawUrl).then(url => {
      if (live) setResolvedUrl(url);
    });
    return () => {
      live = false;
    };
  }, [game.id, isLocalServiceGame, rawUrl]);

  const sandbox = game.external
    ? 'allow-scripts allow-same-origin allow-pointer-lock allow-popups'
    : `allow-scripts allow-forms allow-pointer-lock allow-popups allow-modals${isIsolatedGameFrame(resolvedUrl) ? ' allow-same-origin' : ''}`;
  const attemptIdentity = `${game.id}\0${effectiveReloadEpoch}`;
  const frameIdentity = `${game.id}\0${effectiveReloadEpoch}\0${resolvedUrl}\0${sandbox}`;
  const hasSource = Boolean(resolvedUrl);
  const sourceReady = useDeferredIframeSource(iframeRef, frameIdentity, hasSource);

  const [loadedIdentity, setLoadedIdentity] = useState<string | null>(null);
  const [startup, setStartup] = useState<{ frame: string; state: 'loading' | 'ready' | 'failed' } | null>(null);
  const [revealTimedOutAttempt, setRevealTimedOutAttempt] = useState<string | null>(null);
  const [quickSkipAttempt, setQuickSkipAttempt] = useState<string | null>(null);
  const [slowHintAttempt, setSlowHintAttempt] = useState<string | null>(null);
  const [stalledAttempt, setStalledAttempt] = useState<string | null>(null);
  const [showProgressAttempt, setShowProgressAttempt] = useState<string | null>(null);
  const [dismissedSlowBarAttempt, setDismissedSlowBarAttempt] = useState<string | null>(null);
  const [interactedExternalAttempt, setInteractedExternalAttempt] = useState<string | null>(null);
  const [posterUnmountedAttempt, setPosterUnmountedAttempt] = useState<string | null>(null);
  const [brokenPosterSrc, setBrokenPosterSrc] = useState<string | null>(null);
  const [loadStatusState, setLoadStatusState] = useState<{ attempt: string; data: GameLoadStatus } | null>(null);
  const [elapsedState, setElapsedState] = useState<{ attempt: string; ms: number }>({
    attempt: attemptIdentity,
    ms: 0,
  });
  const byteProgressRef = useRef<{ attempt: string; serverAttempt: number; bytes: number; at: number }>({
    attempt: '',
    serverAttempt: -1,
    bytes: -1,
    at: 0,
  });
  const loadedIdentityRef = useRef<string | null>(null);
  loadedIdentityRef.current = loadedIdentity;
  const frameIdentityRef = useRef<string>(frameIdentity);
  frameIdentityRef.current = frameIdentity;
  const downloadAdvancingRef = useRef(false);

  const activeLoadStatus = loadStatusState?.attempt === attemptIdentity ? loadStatusState.data : null;
  const elapsedMs = elapsedState.attempt === attemptIdentity ? elapsedState.ms : 0;
  const startupState = startup?.frame === frameIdentity ? startup.state : undefined;
  const frameLoaded =
    hasSource
    && sourceReady
    && loadedIdentity === frameIdentity
    && startupState !== 'loading'
    && startupState !== 'failed'
    && activeLoadStatus?.phase !== 'failed';
  const isFailed = startupState === 'failed' || activeLoadStatus?.phase === 'failed';
  const revealTimedOut = revealTimedOutAttempt === attemptIdentity;
  const quickSkipReady = quickSkipAttempt === attemptIdentity;
  const slowHint = slowHintAttempt === attemptIdentity;
  const stalled = stalledAttempt === attemptIdentity;
  const downloadAdvancing =
    activeLoadStatus?.phase === 'downloading'
    && byteProgressRef.current.attempt === attemptIdentity
    && (Date.now() - byteProgressRef.current.at) < DOWNLOAD_STALL_GAP_MS;
  downloadAdvancingRef.current = downloadAdvancing;
  const effectiveStalled = stalled && !downloadAdvancing;
  const posterDismissed =
    frameLoaded
    || (Boolean(game.external)
      ? revealTimedOut
      : (loadedIdentity === frameIdentity && effectiveStalled && !isFailed));
  const frameReady = posterDismissed && !isFailed;
  const showPosterLayer =
    isActive
    && (isFailed || !posterDismissed || posterUnmountedAttempt !== attemptIdentity);
  const loadingIndicatorDismissed =
    dismissedSlowBarAttempt === attemptIdentity
    || interactedExternalAttempt === attemptIdentity;
  const backgroundLoading =
    isActive && posterDismissed && !frameLoaded && !isFailed && !loadingIndicatorDismissed;
  const showSlowBar =
    backgroundLoading
    && (!game.external || quickSkipReady);
  const isDownloadingBundle =
    isActive
    && isLocalServiceGame
    && !frameLoaded
    && !isFailed
    && activeLoadStatus?.phase === 'downloading';

  // Keep the poster layer mounted briefly with data-hidden="true" so its 180ms opacity fade runs
  // across every dismissal path (fast load, external reveal timeout, or late local stall).
  useEffect(() => {
    if (!isActive || !frameReady || posterUnmountedAttempt === attemptIdentity) return;
    const reducedMotion =
      typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      setPosterUnmountedAttempt(attemptIdentity);
      return;
    }
    const timer = window.setTimeout(() => {
      setPosterUnmountedAttempt(attemptIdentity);
    }, POSTER_FADE_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [attemptIdentity, frameReady, isActive, posterUnmountedAttempt]);

  useEffect(() => {
    if (!isActive || !game.external || !posterDismissed || frameLoaded || isFailed) return;
    let timer: number | undefined;
    const clearPending = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };
    const handleWindowBlur = () => {
      clearPending();
      // Defer 0ms so tab/app switches, DevTools, or OS dialogs update visibilityState/hasFocus()
      // before we check whether focus stayed inside this window's child iframe.
      timer = window.setTimeout(() => {
        timer = undefined;
        if (
          document.visibilityState === 'visible'
          && document.hasFocus()
          && iframeRef.current
          && document.activeElement === iframeRef.current
        ) {
          setInteractedExternalAttempt(attemptIdentity);
        }
      }, 0);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') clearPending();
    };
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearPending();
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [attemptIdentity, frameLoaded, game.external, isActive, isFailed, posterDismissed]);

  useEffect(() => {
    onReadyChange?.(game.id, frameReady);
  }, [frameReady, game.id, onReadyChange]);

  useEffect(() => {
    onLoadedChange?.(game.id, frameLoaded);
  }, [frameLoaded, game.id, onLoadedChange]);

  useEffect(() => {
    if (!isActive) return;
    if (frameLoaded) {
      onPlayOutcome?.(game, 'success', attemptIdentity);
    } else if (isFailed) {
      onPlayOutcome?.(game, 'failure', attemptIdentity);
    }
  }, [attemptIdentity, frameLoaded, game, isActive, isFailed, onPlayOutcome]);

  useEffect(() => {
    onDownloadBusyChange?.(game.id, isDownloadingBundle);
    return () => {
      onDownloadBusyChange?.(game.id, false);
    };
  }, [game.id, isDownloadingBundle, onDownloadBusyChange]);

  useEffect(() => {
    onBackgroundLoadingChange?.(game.id, backgroundLoading);
    return () => {
      onBackgroundLoadingChange?.(game.id, false);
    };
  }, [backgroundLoading, game.id, onBackgroundLoadingChange]);

  useEffect(() => {
    if (!hasSource || game.external) return;
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { type?: unknown; state?: unknown } | null;
      if (data?.type !== 'opengame:startup') return;
      if (data.state === 'loading' || data.state === 'ready' || data.state === 'failed') {
        setStartup({ frame: frameIdentity, state: data.state });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameIdentity, game.external, hasSource]);

  useEffect(() => {
    if (!isActive || !isLocalServiceGame || frameLoaded || isFailed) return;
    let cancelled = false;
    const startedAt = Date.now();
    byteProgressRef.current = { attempt: attemptIdentity, serverAttempt: -1, bytes: -1, at: startedAt };

    let interval: number | undefined;
    const stopPolling = () => {
      if (interval !== undefined) {
        window.clearInterval(interval);
        interval = undefined;
      }
    };

    const poll = () => {
      void fetchGameLoadStatus(game.id).then(status => {
        if (cancelled || !status) return;
        const now = Date.now();
        if (
          byteProgressRef.current.attempt !== attemptIdentity
          || status.attempt !== byteProgressRef.current.serverAttempt
          || status.downloadedBytes !== byteProgressRef.current.bytes
        ) {
          byteProgressRef.current = {
            attempt: attemptIdentity,
            serverAttempt: status.attempt,
            bytes: status.downloadedBytes,
            at: now,
          };
        }
        setLoadStatusState({ attempt: attemptIdentity, data: status });
        // Once the template archive is on disk (or failed), stop polling /load-status while the engine boots.
        if (status.phase === 'cached' || status.phase === 'ready' || status.phase === 'failed') {
          stopPolling();
        }
      });
    };

    const initialTimer = retrySeq > 0 ? window.setTimeout(poll, 80) : undefined;
    if (retrySeq === 0) poll();
    interval = window.setInterval(poll, LOAD_STATUS_POLL_MS);
    return () => {
      cancelled = true;
      if (initialTimer !== undefined) window.clearTimeout(initialTimer);
      stopPolling();
    };
  }, [attemptIdentity, frameLoaded, game.id, isActive, isFailed, isLocalServiceGame, retrySeq]);

  useEffect(() => {
    if (!isActive || frameLoaded || isFailed) return;
    const startedAt = Date.now();
    setElapsedState({ attempt: attemptIdentity, ms: 0 });
    const progressTimer = window.setTimeout(() => {
      setShowProgressAttempt(prev => (prev === attemptIdentity ? prev : attemptIdentity));
    }, POSTER_PROGRESS_DELAY_MS);
    const skipTimer = window.setTimeout(() => {
      setQuickSkipAttempt(prev => (prev === attemptIdentity ? prev : attemptIdentity));
    }, QUICK_SKIP_DELAY_MS);
    const reducedMotion =
      typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fadeOutMs = reducedMotion ? 0 : POSTER_FADE_OUT_MS;
    const phaseTimer = window.setTimeout(() => {
      if (game.external) {
        setRevealTimedOutAttempt(prev => (prev === attemptIdentity ? prev : attemptIdentity));
      } else {
        setSlowHintAttempt(prev => (prev === attemptIdentity ? prev : attemptIdentity));
      }
    }, game.external ? EXTERNAL_REVEAL_TIMEOUT_MS : LOCAL_SLOW_HINT_MS);
    const externalFadeEndTimer = game.external
      ? window.setTimeout(() => {
          setPosterUnmountedAttempt(prev => (prev === attemptIdentity ? prev : attemptIdentity));
        }, EXTERNAL_REVEAL_TIMEOUT_MS + fadeOutMs)
      : undefined;
    const stalledTimer = window.setTimeout(() => {
      setStalledAttempt(prev => (prev === attemptIdentity ? prev : attemptIdentity));
    }, STALLED_ESCALATION_MS);
    const localStalledFadeEndTimer = !game.external
      ? window.setTimeout(() => {
          if (loadedIdentityRef.current === frameIdentityRef.current && !downloadAdvancingRef.current) {
            setPosterUnmountedAttempt(prev => (prev === attemptIdentity ? prev : attemptIdentity));
          }
        }, STALLED_ESCALATION_MS + fadeOutMs)
      : undefined;
    const ticker = window.setInterval(() => {
      setElapsedState({ attempt: attemptIdentity, ms: Math.max(0, Date.now() - startedAt) });
    }, PROGRESS_TICK_MS);
    return () => {
      window.clearTimeout(progressTimer);
      window.clearTimeout(skipTimer);
      window.clearTimeout(phaseTimer);
      if (externalFadeEndTimer !== undefined) window.clearTimeout(externalFadeEndTimer);
      window.clearTimeout(stalledTimer);
      if (localStalledFadeEndTimer !== undefined) window.clearTimeout(localStalledFadeEndTimer);
      window.clearInterval(ticker);
    };
  }, [attemptIdentity, frameLoaded, game.external, isActive, isFailed]);

  useEffect(() => {
    const frame = iframeRef.current;
    if (!frame || !sourceReady || !hasSource) return;
    const onNativeError = () => {
      setStartup(prev => (prev?.frame === frameIdentity && prev.state === 'ready' ? prev : { frame: frameIdentity, state: 'failed' }));
    };
    frame.addEventListener('error', onNativeError);
    return () => frame.removeEventListener('error', onNativeError);
  }, [frameIdentity, hasSource, sourceReady]);

  const handleRetry = useCallback(() => {
    setStartup(null);
    setLoadedIdentity(null);
    setRevealTimedOutAttempt(null);
    setQuickSkipAttempt(null);
    setSlowHintAttempt(null);
    setStalledAttempt(null);
    setShowProgressAttempt(null);
    setDismissedSlowBarAttempt(null);
    setLoadStatusState(null);
    if (isLocalServiceGame) {
      void resetGameLoad(game.id).finally(() => {
        setRetrySeq(v => v + 1);
      });
      return;
    }
    setRetrySeq(v => v + 1);
  }, [game.id, isLocalServiceGame]);

  // Sync audio state: muted when warm in background, live user preference when active.
  const effectiveAudio: GameAudioPref = useMemo(
    () => (isActive ? audioPref : { muted: true, volume: 0 }),
    [audioPref, isActive],
  );

  useEffect(() => {
    postGameAudioState(iframeRef.current, effectiveAudio);
  }, [effectiveAudio, frameIdentity]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { type?: unknown } | null;
      if (data?.type === 'vela:game-audio-ready' || data?.type === 'om:audio-guard-ready') {
        postGameAudioState(iframeRef.current, effectiveAudio);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [effectiveAudio]);

  // Point parent's activeIframeRef at the active slot and transfer keyboard focus on promotion.
  useEffect(() => {
    if (!isActive) {
      wasActiveRef.current = false;
      return;
    }
    activeIframeRef.current = iframeRef.current;
    postGameAudioState(iframeRef.current, audioPref);
    if (!wasActiveRef.current) {
      wasActiveRef.current = true;
      onActiveFrameLoadRef.current?.();
      const frame = iframeRef.current;
      if (frame) {
        frame.focus({ preventScroll: true });
        try {
          frame.contentWindow?.focus();
        } catch {
          /* Cross-origin frames may deny contentWindow.focus(). */
        }
      }
    }
  }, [activeIframeRef, audioPref, isActive]);

  const posterSrc = coverUrl(game) ?? genreCovers[game.genre] ?? null;
  const localizedTitle = game.i18n?.[locale]?.title || game.title;
  const externalUrl = game.external?.url;
  const slotViewportOverride = isActive ? viewportOverride : undefined;
  const orientation = resolveSlotOrientation(game, slotViewportOverride);
  const effectiveViewport =
    slotViewportOverride ?? (game.orientation === 'portrait' ? 'mobile' : 'desktop');
  const loadingView = computeLoadingPresentation({
    isExternal: Boolean(game.external),
    localizedTitle,
    externalUrl,
    loadStatus: activeLoadStatus,
    elapsedMs,
    stalled,
    downloadAdvancing,
    t,
  });
  const showFullRecoveryActions = slowHint || loadingView.effectiveStalled;
  const showInteractiveLoadingActions = quickSkipReady || showFullRecoveryActions;

  const renderRecoveryActions = (options?: { includeRetryAndExternal?: boolean; dismissAction?: ReactNode }) => (
    <div className="om-gf-slow-bar-actions">
      {options?.includeRetryAndExternal !== false && (
        <Button
          variant="plain"
          type="button"
          className="om-gf-recovery-btn"
          onClick={handleRetry}
        >
          <RemixIcon name="refresh-line" size={12} />
          <span>{t('Retry')}</span>
        </Button>
      )}
      {options?.includeRetryAndExternal !== false && externalUrl && (
        <a
          className="om-gf-recovery-btn"
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <RemixIcon name="external-link-line" size={12} />
          <span>{t('Open original')}</span>
        </a>
      )}
      {onNext && (
        <Button
          variant="plain"
          type="button"
          className="om-gf-recovery-btn"
          data-primary="true"
          onClick={onNext}
        >
          <RemixIcon name="arrow-down-s-line" size={13} />
          <span>{t('Next game')}</span>
        </Button>
      )}
      {options?.dismissAction}
    </div>
  );

  return (
    <div
      className="om-gf-frame-card"
      data-orientation={orientation}
      data-slot-state={isActive ? 'active' : 'warm'}
      data-slot-game-id={game.id}
      data-entering={isActive && transitionDirection ? transitionDirection : undefined}
      aria-hidden={!isActive || undefined}
    >
      <div className="om-sa-iframe-stage" data-viewport={effectiveViewport}>
        <iframe
          ref={el => {
            iframeRef.current = el;
            if (isActive) activeIframeRef.current = el;
          }}
          key={`${game.id}:${effectiveReloadEpoch}:${sandbox}`}
          className="om-gf-frame-iframe"
          title={localizedTitle}
          tabIndex={isActive ? 0 : -1}
          {...(sourceReady && hasSource ? { src: resolvedUrl } : {})}
          sandbox={sandbox}
          allow="fullscreen; gamepad; autoplay; clipboard-write"
          onLoad={() => {
            if (!sourceReady) return;
            setLoadedIdentity(frameIdentity);
            postGameAudioState(iframeRef.current, isActive ? audioPref : { muted: true, volume: 0 });
            if (isActive) onActiveFrameLoad?.();
          }}
          onError={() => {
            if (!sourceReady || !hasSource) return;
            setStartup(prev => (prev?.frame === frameIdentity && prev.state === 'ready' ? prev : { frame: frameIdentity, state: 'failed' }));
          }}
        />
      </div>

      {isActive && !frameLoaded && !isFailed && !loadingIndicatorDismissed && (
        <div
          className="om-gf-poster-progress"
          role="progressbar"
          aria-label={t('Loading…')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={loadingView.percent}
        >
          <div
            className="om-gf-poster-progress-bar"
            data-determinate="true"
            style={{ transform: `scaleX(${Math.max(0, Math.min(100, loadingView.percent)) / 100})` }}
          />
        </div>
      )}

      {showPosterLayer && (
        <div
          className="om-gf-poster-layer"
          data-hidden={frameReady ? 'true' : undefined}
        >
          {posterSrc && brokenPosterSrc !== posterSrc ? (
            <img
              className="om-gf-poster-img"
              src={posterSrc}
              alt=""
              decoding="async"
              onError={() => setBrokenPosterSrc(posterSrc)}
            />
          ) : (
            <div className="om-gf-poster-fallback">
              <OpenDesignLoadingMark height={26} />
              <span className="om-gf-poster-fallback-title">{localizedTitle}</span>
            </div>
          )}

          {isFailed ? (
            <div className="om-gf-poster-failed" role="alert">
              <RemixIcon name="alert-line" size={18} />
              <span>{t('This game could not be loaded.')}</span>
              <div className="om-gf-poster-failed-actions">
                {renderRecoveryActions()}
              </div>
            </div>
          ) : (
            showProgressAttempt === attemptIdentity && (
              <div
                className="om-gf-poster-loading"
                data-interactive={showInteractiveLoadingActions || undefined}
              >
                <div className="om-gf-loading-head">
                  {loadingView.effectiveStalled ? (
                    <RemixIcon name="alert-line" size={13} className="om-gf-slow-bar-warn" />
                  ) : (
                    <span className="om-gf-poster-spinner" aria-hidden="true" />
                  )}
                  <span className="om-gf-loading-title" role="status">{loadingView.stageText}</span>
                  <span className="om-gf-loading-pct" aria-hidden="true">{`${loadingView.percent}%`}</span>
                </div>
                <div className="om-gf-loading-track" aria-hidden="true">
                  <div
                    className="om-gf-loading-fill"
                    style={{ transform: `scaleX(${Math.max(0, Math.min(100, loadingView.percent)) / 100})` }}
                  />
                </div>
                {(loadingView.detailMeta || loadingView.expectationNote) && (
                  <div className="om-gf-loading-meta" aria-hidden="true">
                    {[loadingView.detailMeta, loadingView.expectationNote].filter(Boolean).join(' · ')}
                  </div>
                )}
                {showInteractiveLoadingActions && renderRecoveryActions({
                  includeRetryAndExternal: showFullRecoveryActions,
                })}
              </div>
            )
          )}
        </div>
      )}

      {showSlowBar && (
        <div className="om-gf-slow-bar" data-stalled={loadingView.effectiveStalled || undefined}>
          <div className="om-gf-slow-bar-status">
            {loadingView.effectiveStalled ? (
              <RemixIcon name="alert-line" size={14} className="om-gf-slow-bar-warn" />
            ) : (
              <span className="om-gf-poster-spinner" aria-hidden="true" />
            )}
            <span role="status">
              {loadingView.effectiveStalled ? t('Taking longer than expected') : t('Still loading…')}
            </span>
            <span className="om-gf-loading-pct" aria-hidden="true">{`${loadingView.percent}%`}</span>
          </div>
          {loadingView.expectationNote && (
            <div className="om-gf-loading-meta" aria-hidden="true">{loadingView.expectationNote}</div>
          )}
          {renderRecoveryActions({
            dismissAction: (
              <IconButton
                variant="plain"
                className="om-gf-slow-bar-close"
                aria-label={t('Dismiss')}
                onClick={() => setDismissedSlowBarAttempt(attemptIdentity)}
                icon={<RemixIcon name="close-line" size={13} />}
              />
            ),
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Staggered 4-slot warm iframe deck keeping active, up to 2 upcoming games, and previous
 * local catalog games mounted in DOM while prioritizing the active game first.
 */
export function GameFeedFramePool({
  activeGame,
  nextGame,
  nextGames,
  previousGame,
  transitionDirection,
  audioPref,
  reloadEpochById,
  viewportOverride,
  activeIframeRef,
  bridgeToken,
  onActiveFrameLoad,
  onNext,
  onActiveBackgroundLoadingChange,
  onActiveLoadedChange,
  onActivePlayOutcome,
}: GameFeedFramePoolProps) {
  const [readyById, setReadyById] = useState<Record<string, boolean>>({});
  const [loadedById, setLoadedById] = useState<Record<string, boolean>>({});
  const [downloadBusyById, setDownloadBusyById] = useState<Record<string, boolean>>({});
  const [backgroundLoadingById, setBackgroundLoadingById] = useState<Record<string, boolean>>({});
  const mountedIdsRef = useRef<Set<string>>(new Set());
  const activeReady = Boolean(readyById[activeGame.id]);
  const activeLoaded = Boolean(loadedById[activeGame.id]);
  const activeDownloadBusy = Boolean(downloadBusyById[activeGame.id]);
  const activeBackgroundLoading = Boolean(backgroundLoadingById[activeGame.id]);

  useEffect(() => {
    onActiveBackgroundLoadingChange?.(activeBackgroundLoading);
  }, [activeBackgroundLoading, onActiveBackgroundLoadingChange]);

  useEffect(() => {
    onActiveLoadedChange?.(activeLoaded);
  }, [activeLoaded, onActiveLoadedChange]);

  useEffect(() => () => {
    onActiveBackgroundLoadingChange?.(false);
    onActiveLoadedChange?.(false);
  }, [onActiveBackgroundLoadingChange, onActiveLoadedChange]);

  // Preconnect upcoming external H5 hosts (plus active/next1 game subdomain) so swiping skips DNS + TLS latency.
  useEffect(() => {
    const upcoming = [activeGame, nextGame, ...(nextGames ?? [])];
    for (let idx = 0; idx < upcoming.length; idx += 1) {
      const candidate = upcoming[idx];
      if (candidate?.external?.embeddable) {
        warmExternalGameOrigins(candidate.external.url, { includeGameSubdomain: idx <= 1 });
      }
    }
  }, [activeGame, nextGame, nextGames]);

  const [warmState, setWarmState] = useState<{ activeId: string; stage: 0 | 1 | 2 }>(() => ({
    activeId: activeGame.id,
    stage: 0,
  }));

  const effectiveStage: 0 | 1 | 2 =
    warmState.activeId === activeGame.id
      ? (activeReady && warmState.stage < 1 ? 1 : warmState.stage)
      : (mountedIdsRef.current.has(activeGame.id) || activeReady ? 1 : 0);

  useEffect(() => {
    setWarmState(cur => {
      if (cur.activeId !== activeGame.id) {
        return {
          activeId: activeGame.id,
          stage: mountedIdsRef.current.has(activeGame.id) || activeReady ? 1 : 0,
        };
      }
      if (activeReady && cur.stage < 1) {
        return { activeId: activeGame.id, stage: 1 };
      }
      return cur;
    });
  }, [activeGame.id, activeReady]);

  useEffect(() => {
    if (effectiveStage >= 2) return;
    if (effectiveStage === 0) {
      if (activeDownloadBusy) return;
      const timer = window.setTimeout(() => {
        setWarmState(cur =>
          cur.activeId === activeGame.id && cur.stage < 1
            ? { activeId: activeGame.id, stage: 1 }
            : cur,
        );
      }, WARM_STAGE_1_FALLBACK_MS);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      setWarmState(cur =>
        cur.activeId === activeGame.id && cur.stage < 2
          ? { activeId: activeGame.id, stage: 2 }
          : cur,
      );
    }, WARM_STAGE_2_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [activeDownloadBusy, activeGame.id, effectiveStage]);

  const handleReadyChange = useMemo(
    () => (gameId: string, ready: boolean) => {
      setReadyById(prev => (prev[gameId] === ready ? prev : { ...prev, [gameId]: ready }));
    },
    [],
  );

  const handleLoadedChange = useMemo(
    () => (gameId: string, loaded: boolean) => {
      setLoadedById(prev => (Boolean(prev[gameId]) === loaded ? prev : { ...prev, [gameId]: loaded }));
    },
    [],
  );

  const handleDownloadBusyChange = useMemo(
    () => (gameId: string, busy: boolean) => {
      setDownloadBusyById(prev => (Boolean(prev[gameId]) === busy ? prev : { ...prev, [gameId]: busy }));
    },
    [],
  );

  const handleBackgroundLoadingChange = useMemo(
    () => (gameId: string, loading: boolean) => {
      setBackgroundLoadingById(prev =>
        Boolean(prev[gameId]) === loading ? prev : { ...prev, [gameId]: loading },
      );
    },
    [],
  );

  const slots: WarmSlotSpec[] = useMemo(() => {
    const list: WarmSlotSpec[] = [{ game: activeGame, role: 'active' }];
    const seen = new Set<string>([activeGame.id]);

    const orderedNext = nextGames && nextGames.length > 0
      ? nextGames
      : (nextGame ? [nextGame] : []);
    const next1 = orderedNext[0] ?? null;
    const next2 = orderedNext[1] ?? null;

    if (
      canPrewarmGame(next1)
      && !seen.has(next1.id)
      && (effectiveStage >= 1 || mountedIdsRef.current.has(next1.id))
    ) {
      list.push({ game: next1, role: 'next' });
      seen.add(next1.id);
    }
    if (
      canPrewarmGame(next2)
      && !seen.has(next2.id)
      && (effectiveStage >= 2 || mountedIdsRef.current.has(next2.id))
    ) {
      list.push({ game: next2, role: 'next2' });
      seen.add(next2.id);
    }
    if (
      canPrewarmGame(previousGame)
      && !seen.has(previousGame.id)
      && (effectiveStage >= 2 || mountedIdsRef.current.has(previousGame.id))
    ) {
      list.push({ game: previousGame, role: 'prev' });
      seen.add(previousGame.id);
    }
    return list;
  }, [activeGame, effectiveStage, nextGame, nextGames, previousGame]);

  useEffect(() => {
    mountedIdsRef.current = new Set(slots.map(slot => slot.game.id));
  }, [slots]);

  return (
    <>
      {slots.map(slot => (
        <GameFeedWarmSlot
          key={slot.game.id}
          game={slot.game}
          isActive={slot.role === 'active'}
          transitionDirection={transitionDirection}
          audioPref={audioPref}
          reloadEpoch={reloadEpochById[slot.game.id] ?? 0}
          viewportOverride={viewportOverride}
          activeIframeRef={activeIframeRef}
          bridgeToken={bridgeToken}
          onActiveFrameLoad={slot.role === 'active' ? onActiveFrameLoad : undefined}
          onReadyChange={handleReadyChange}
          onLoadedChange={handleLoadedChange}
          onPlayOutcome={slot.role === 'active' ? onActivePlayOutcome : undefined}
          onDownloadBusyChange={handleDownloadBusyChange}
          onBackgroundLoadingChange={handleBackgroundLoadingChange}
          onNext={slot.role === 'active' ? onNext : undefined}
        />
      ))}
    </>
  );
}
