// "Play while you wait": a game build takes minutes, so the building stage offers community games
// and, once the player leaves for one, a banner keeps the build in view and brings them back when it ends.
import { Button } from 'open-design-ui/button';
import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { OpenDesignLoadingMark } from '../components/ui/OpenDesignLoadingMark';
import { useI18n } from '../i18n/I18n';
import { useBuildWait } from './buildWaitStore';
import { RemixIcon } from '../icons/RemixIcons';
import guideHandUrl from '../motion/game/art/guide-hand.webp';
import './gameBuildWait.css';

/** After this long the build is described as slower than usual instead of showing an estimate. */
export const BUILD_TAKING_LONG_MS = 10 * 60 * 1000;

export type GameBuildWaitPhase = 'building' | 'ready' | 'stopped';

export function formatBuildElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function useNow(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [enabled]);
  return now;
}

/** Where the app-wide strip goes: the top of the main stage, right of the sidebar and under any campaign banner. */
const STRIP_ANCHOR = '.om-app-stage-body';
const STRIP_GAP = 4;

type StripPlacement = { top: number; left: number; right: number };

function useStripPlacement(): StripPlacement | null {
  const [placement, setPlacement] = useState<StripPlacement | null>(null);
  useLayoutEffect(() => {
    const anchor = document.querySelector<HTMLElement>(STRIP_ANCHOR);
    if (!anchor) return;
    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      setPlacement({
        top: Math.round(rect.top) + STRIP_GAP,
        left: Math.round(rect.left) + STRIP_GAP,
        right: Math.round(window.innerWidth - rect.right) + STRIP_GAP,
      });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(anchor);
    if (anchor.parentElement) observer?.observe(anchor.parentElement);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return placement;
}

type NotificationState = 'unavailable' | NotificationPermission;

function readNotificationState(): NotificationState {
  return typeof Notification === 'undefined' ? 'unavailable' : Notification.permission;
}

/** Shows a system notification only when the page is hidden and the player already allowed it. */
export function notifyBuildFinishedInBackground(title: string, body: string): void {
  if (typeof document === 'undefined' || !document.hidden) return;
  if (readNotificationState() !== 'granted') return;
  try {
    const note = new Notification(title, { body, tag: 'opengame-build-finished' });
    note.onclick = () => {
      window.focus();
      note.close();
    };
  } catch {
    // Some embedded browsers expose Notification but refuse to construct it.
  }
}

/** The game boards' pointing hand, tapping the button so the way out of the wait is obvious at a glance. */
function TapHint() {
  return (
    <span className="om-sa-build-wait-hand" aria-hidden="true">
      <img src={guideHandUrl} alt="" width={46} height={60} decoding="async" />
    </span>
  );
}

export function GameBuildWaitStage({
  startedAt,
  followKey,
  onPlayWhileWaiting,
  onEnableNotifications,
}: {
  startedAt: number | null;
  /** This build; once the player went to play from it, coming back shows the button without the tap hint. */
  followKey?: { chatId: string | null; artifactId: string };
  /** Absent when there is no community game to offer (outside Game mode). */
  onPlayWhileWaiting?: () => void;
  onEnableNotifications?: () => void;
}) {
  const { t } = useI18n();
  const now = useNow(startedAt !== null);
  const elapsed = startedAt === null ? null : now - startedAt;
  const takingLong = elapsed !== null && elapsed >= BUILD_TAKING_LONG_MS;
  const [notifyState, setNotifyState] = useState<NotificationState>(readNotificationState);
  const followed = useBuildWait();
  const showTapHint = !(followKey && followed?.playedWhileWaiting
    && followed.chatId === followKey.chatId && followed.artifactId === followKey.artifactId);
  const enableNotifications = () => {
    onEnableNotifications?.();
    if (typeof Notification === 'undefined') return;
    void Notification.requestPermission().then(setNotifyState).catch(() => {});
  };

  return (
    <div className="om-sa-game-draft-stage om-sa-build-wait" data-taking-long={takingLong ? 'true' : 'false'}>
      <OpenDesignLoadingMark height={28} />
      <strong>{t('Building your game')}</strong>
      {elapsed !== null && (
        <span className="om-sa-build-wait-elapsed" aria-live="off">
          {t('Waited {time}', { time: formatBuildElapsed(elapsed) })}
        </span>
      )}
      <div className="om-sa-build-wait-track" data-indeterminate="true" aria-hidden>
        <span />
      </div>
      <p className="om-muted">
        {takingLong
          ? t('Taking longer than usual. Still building.')
          : onPlayWhileWaiting
            ? t('Takes a few minutes and keeps going if you leave. Play a few games meanwhile — we’ll call you back.')
            : t('The game will load here when it is ready.')}
      </p>
      {onPlayWhileWaiting && (
        <div className="om-sa-game-draft-actions">
          <Button variant="ghost" className="om-button h-auto om-sa-build-wait-play" data-primary data-hinted={showTapHint || undefined} onClick={onPlayWhileWaiting}>
            <RemixIcon name="gamepad-line" size={16} />
            <span>{t('Play games while you wait')}</span>
          </Button>
          {showTapHint && <TapHint />}
        </div>
      )}
      {notifyState === 'default' && onEnableNotifications && (
        <Button variant="plain" type="button" className="om-sa-build-wait-notify" onClick={enableNotifications}>
          <RemixIcon name="alert-line" size={14} />
          <span>{t('Notify me when it’s ready')}</span>
        </Button>
      )}
    </div>
  );
}

/** Stands in for the game name while translating the banner label; never shown. */
const TITLE_SLOT = '\uE000';

export function GameBuildWaitBanner({
  phase,
  title,
  startedAt,
  onBack,
  onDismiss,
}: {
  phase: GameBuildWaitPhase;
  title: string;
  startedAt: number | null;
  onBack: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const now = useNow(phase === 'building' && startedAt !== null);
  const placement = useStripPlacement();
  // Translate with a placeholder for the title and split around it, so a long game name can truncate on
  // its own while the timer and the surrounding words stay visible.
  const template = phase === 'ready'
    ? t('{title} is ready', { title: TITLE_SLOT })
    : phase === 'stopped'
      ? t('{title} stopped building', { title: TITLE_SLOT })
      : startedAt === null
        ? t('{title} is building', { title: TITLE_SLOT })
        : t('{title} is building · {time}', { title: TITLE_SLOT, time: formatBuildElapsed(now - startedAt) });
  const slot = template.indexOf(TITLE_SLOT);
  const label = slot < 0
    ? template
    : (
      <>
        {template.slice(0, slot)}
        <span className="om-sa-build-wait-banner-title" title={title}>{title}</span>
        {template.slice(slot + TITLE_SLOT.length)}
      </>
    );
  // Announce phase changes only; the visible label carries a timer that changes every second.
  const announcement = phase === 'ready'
    ? t('{title} is ready', { title })
    : phase === 'stopped'
      ? t('{title} stopped building', { title })
      : t('{title} is building', { title });
  const banner = (
    <div className="om-sa-build-wait-banner" data-phase={phase} style={placement ?? undefined}>
      <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
      <span className="om-sa-build-wait-banner-icon" aria-hidden>
        {phase === 'building'
          ? <span className="om-sa-build-wait-banner-spinner" />
          : <RemixIcon name={phase === 'ready' ? 'check-line' : 'error-warning-line'} size={14} />}
      </span>
      <span className="om-sa-build-wait-banner-label" aria-hidden="true">{label}</span>
      <Button variant="plain" type="button" className="om-sa-build-wait-banner-action" onClick={onBack}>
        {phase === 'ready' ? t('Play now', undefined, 'finished game') : phase === 'stopped' ? t('Take a look') : t('Back to my game')}
      </Button>
      {phase !== 'building' && (
        <Button variant="plain" type="button" className="om-sa-build-wait-banner-close" aria-label={t('Dismiss notice')} onClick={onDismiss}>
          <RemixIcon name="close-line" size={14} />
        </Button>
      )}
    </div>
  );
  // The app-wide bar is portalled to the document so no transformed ancestor shifts its fixed position.
  return typeof document !== 'undefined' ? createPortal(banner, document.body) : banner;
}
