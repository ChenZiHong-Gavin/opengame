import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import qrcode from 'qrcode-generator';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { currentProductId } from '../../../shared/product-identity';
import type { AccountSummary } from '../../../shared/provider-directory';
import type {
  WebPublicationRecord,
  WebPublishMode,
  WebPublishStatusResponse,
  WebPublishTargetKind,
} from '../../../shared/web-publish';
import { useI18n, type Translate } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useAccountSummary } from '../motion/AccountSettings';
import { gatewayRequest } from '../motion/gatewayClient';
import { notifyProvidersChanged } from '../motion/useProviderDirectory';
import { publishAccountAttribution } from '../motion/pageTracking';
import { newTrackingId, send } from '../motion/reporting';
import { flushPendingRemixSaves, hasPendingRemixSaves, useCopySyncedVersion } from '../motion/game/gameSkins';
import { Popover } from './ui/Popover';
import { WebPublishApiError, webPublishClient, webPublishErrorKind, type WebPublishErrorKind } from './webPublishClient';
import { WebPublishStatsStrip } from './WebPublishStatsStrip';
import { normalizeWebPublishStats } from './webPublishStats';
import './webPublishPopover.css';

export interface WebPublishPopoverProps {
  targetKind: WebPublishTargetKind;
  targetId: string;
  filePath?: string;
  sourcePath?: string;
  embedUrl?: string;
  title?: string;
  revisionKey?: string;
  compact?: boolean;
  lazy?: boolean;
  disabled?: boolean;
  triggerLabel?: string;
  triggerIcon?: string | null;
  triggerClassName?: string;
  showTriggerTitle?: boolean;
  iconOnly?: boolean;
  autoOpen?: boolean;
  onAutoOpenConsumed?: () => void;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
  onCopyUrl?: (url: string) => void | Promise<void>;
  onOpenAccount?: () => void;
  /** Optional external status observer so sibling surfaces (e.g. sidebar stats card) stay synced. */
  onStatusChange?: (status: WebPublishStatusResponse | null) => void;
  /** Optional observer of the popover opening and closing, so a parent can avoid covering it. */
  onOpenChange?: (open: boolean) => void;
  /** Optional play count provided by a parent surface so the Share trigger can display a live badge before opening. */
  triggerPlaysCount?: number;
}

type ActiveOp = WebPublishMode | 'stop' | null;
type PublishNoticeState = 'ready_to_copy' | 'copied' | null;

export function buildShareOnXUrl(
  url: string,
  options: { title?: string; targetKind: WebPublishTargetKind },
): string {
  const cleanTitle = options.title?.trim();
  const hashtag = options.targetKind === 'game' || currentProductId() === 'opengame' ? '#OpenGame' : '#OpenMotion';
  const text = options.targetKind === 'game'
    ? cleanTitle
      ? `Play "${cleanTitle}" — made with ${hashtag}`
      : `Play my new game — made with ${hashtag}`
    : cleanTitle
      ? `Check out "${cleanTitle}" — made with ${hashtag}`
      : `Check out what I made with ${hashtag}`;
  const intent = new URL('https://x.com/intent/tweet');
  intent.searchParams.set('text', text);
  intent.searchParams.set('url', url);
  return intent.toString();
}

export function buildSharePitchText(
  url: string,
  options: { title?: string; targetKind: WebPublishTargetKind; t?: Translate },
): string {
  const cleanTitle = options.title?.trim();
  const format: Translate = options.t ?? ((message, values) =>
    message.replace(/\{(\w+)\}/g, (_match, key: string) => String(values?.[key] ?? '')));
  if (options.targetKind === 'game') {
    return cleanTitle
      ? format('Play "{title}" — I made this playable game with OpenDesign: {url}', { title: cleanTitle, url })
      : format('Play my new game made with OpenDesign: {url}', { url });
  }
  return cleanTitle
    ? format('Check out "{title}" made with OpenDesign: {url}', { title: cleanTitle, url })
    : format('Check out what I made with OpenDesign: {url}', { url });
}

function buildShareQrDataUrl(url: string): string | null {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createDataURL(4, 2);
  } catch {
    return null;
  }
}

function formatPublishError(err: unknown, fallback: string, t: (key: string) => string): string {
  if (err instanceof WebPublishApiError && err.code === 'NETWORK_ERROR') {
    return t('Could not reach the local OpenMotion service. Make sure the server is running and refresh the page.');
  }
  return err instanceof Error ? err.message : fallback;
}

function formatCompactBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function mergePublicationStatus(
  prev: WebPublishStatusResponse | null,
  targetKind: WebPublishTargetKind,
  targetId: string,
  publication: WebPublicationRecord,
  freshness: WebPublishStatusResponse['freshness'],
): WebPublishStatusResponse {
  const previousList = prev?.publications ?? [];
  const nextList = [publication, ...previousList.filter(item => item.filePath !== publication.filePath)];
  const optimization = publication.optimization ?? prev?.optimization;
  return {
    ...(prev ?? {}),
    targetKind: prev?.targetKind ?? targetKind,
    targetId: prev?.targetId ?? targetId,
    projectId: prev?.projectId ?? targetId,
    accountSignedIn: true,
    accountState: 'signed-in',
    freshness,
    fileCount: publication.fileCount,
    totalBytes: publication.totalBytes,
    bundledAssetCount: publication.bundledAssetCount ?? prev?.bundledAssetCount ?? 0,
    ...(optimization ? { optimization } : {}),
    publications: nextList,
    deployments: nextList,
    active: publication,
  };
}

/**
 * Unified cloud-publishing popover used across Design Studio, Game Studio,
 * and Super Agent's Artifact Browser Pane. Handles all four publish target
 * kinds (`design`, `game`, `motion`, `html`), automatic local media bundling,
 * SHA-256 freshness detection, in-popover OpenDesign sign-in, and link access
 * lifecycle (`publish`, `resume`, `new_link`, `unpublish`).
 */
export function WebPublishPopover({
  targetKind,
  targetId,
  filePath,
  sourcePath,
  embedUrl,
  title,
  revisionKey,
  compact = false,
  lazy = false,
  disabled = false,
  triggerLabel,
  triggerIcon = 'share-forward-line',
  triggerClassName,
  showTriggerTitle = true,
  iconOnly = false,
  autoOpen = false,
  onAutoOpenConsumed,
  side = 'bottom',
  align = 'end',
  onNotify,
  onCopyUrl,
  onOpenAccount,
  onStatusChange,
  onOpenChange,
  triggerPlaysCount,
}: WebPublishPopoverProps) {
  const { t, locale } = useI18n();
  const showPlayStats = targetKind !== 'motion';
  const remixSyncedVersion = useCopySyncedVersion(targetKind === 'game' ? targetId : null);
  const [open, setOpenState] = useState(false);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  useEffect(() => {
    onOpenChangeRef.current?.(open);
  }, [open]);
  // Opening the popover is the share intent; the operations below report their observed results.
  const openRef = useRef(false);
  const setOpen = useCallback((next: boolean) => {
    if (next && !openRef.current) send('ui_click', { page_name: 'creative_studio', area: 'web_publish', element: 'open_publish', publish_target: targetKind });
    openRef.current = next;
    setOpenState(next);
  }, [targetKind]);
  const { account, refresh: refreshAccount, setAccount } = useAccountSummary({ eager: !lazy });
  const publishHookId = targetKind === 'game' ? 'game_publish_signin' as const : 'cloud_share_signin' as const;
  const [status, setStatus] = useState<WebPublishStatusResponse | null>(null);
  const resolvedAccountState: AccountSummary['state'] | undefined =
    account?.state ?? status?.accountState ?? (status ? (status.accountSignedIn ? 'signed-in' : 'signed-out') : undefined);
  const accountStateRef = useRef<AccountSummary['state'] | undefined>(resolvedAccountState);
  accountStateRef.current = resolvedAccountState;
  const reportPublish = useCallback((action: 'publish' | 'resume' | 'new_link' | 'stop' | 'copy_link' | 'sign_in', outcome: 'success' | 'failure' | 'cancelled',
    extra: { copied?: boolean; error_kind?: WebPublishErrorKind; hook_id?: typeof publishHookId; entry_id?: string; accountState?: AccountSummary['state'] } = {}) => {
    const { accountState: explicitAccountState, ...rest } = extra;
    send('web_publish_result', {
      publish_target: targetKind,
      action,
      outcome,
      publish_attempt_id: newTrackingId(),
      ...publishAccountAttribution(explicitAccountState ?? accountStateRef.current),
      ...rest,
    });
  }, [targetKind]);
  const [loading, setLoading] = useState(false);
  const [activeOp, setActiveOp] = useState<ActiveOp>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [publishNotice, setPublishNotice] = useState<PublishNoticeState>(null);
  const [prepublishEnabled, setPrepublishEnabled] = useState(true);
  const currentTargetKey = `${targetKind}:${targetId}:${filePath ?? ''}`;
  const deployAfterSignInTargetRef = useRef<string | null>(null);
  const prevAccountStateRef = useRef<AccountSummary['state'] | undefined>(undefined);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRefreshedKeyRef = useRef<string | null>(null);
  const statusGenerationRef = useRef(0);
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  useEffect(() => {
    statusGenerationRef.current += 1;
    deployAfterSignInTargetRef.current = null;
    setOpen(false);
    setStatus(null);
    setError(null);
    setPrepublishEnabled(true);
    setCopied(false);
    setPublishNotice(null);
  }, [targetKind, targetId, filePath]);

  useEffect(() => {
    if (!autoOpen) return;
    setOpen(true);
    onAutoOpenConsumed?.();
  }, [autoOpen, onAutoOpenConsumed]);

  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
  }, []);

  const refreshStatus = useCallback(async (refreshRemote = false, options: { silent?: boolean } = {}) => {
    if (!targetId) return;
    if (!options.silent) {
      statusGenerationRef.current += 1;
      setLoading(true);
      setError(null);
    }
    const requestGeneration = statusGenerationRef.current;
    try {
      if (targetKind === 'game' && hasPendingRemixSaves(targetId)) {
        await flushPendingRemixSaves(targetId);
      }
      const next = await webPublishClient.getStatus(targetKind, targetId, {
        filePath,
        sourcePath,
        embedUrl,
        title,
        refresh: refreshRemote,
      });
      if (requestGeneration !== statusGenerationRef.current) return;
      setStatus(next);
      if (refreshRemote && !options.silent && next.refreshFailed) {
        onNotifyRef.current?.(t(showPlayStats
          ? 'Could not refresh play stats. Showing last known data.'
          : 'Could not check share status'), 'error');
      }
    } catch (err) {
      if (requestGeneration !== statusGenerationRef.current) return;
      if (!options.silent) {
        const msg = formatPublishError(err, t('Could not check share status'), t);
        if (refreshRemote) onNotifyRef.current?.(msg, 'error');
        else setError(msg);
      }
    } finally {
      if (!options.silent && requestGeneration === statusGenerationRef.current) {
        setLoading(false);
      }
    }
  }, [embedUrl, filePath, showPlayStats, sourcePath, t, targetId, targetKind, title]);

  useEffect(() => {
    if (!open) {
      setPublishNotice(null);
      autoRefreshedKeyRef.current = null;
      return;
    }
    void refreshAccount();
    void refreshStatus(false);
  }, [open, targetId, filePath, revisionKey, remixSyncedVersion, refreshAccount, refreshStatus]);

  const copyUrl = useCallback(async (url: string, notifyUser = true) => {
    let copiedLink = false;
    try {
      if (notifyUser && onCopyUrl) {
        await onCopyUrl(url);
        copiedLink = true;
      } else {
        if (!navigator.clipboard?.writeText) {
          throw new Error('Clipboard API unavailable');
        }
        const shareText = buildSharePitchText(url, {
          title: title || status?.title || status?.active?.name,
          targetKind,
          t,
        });
        await navigator.clipboard.writeText(shareText);
        copiedLink = true;
        if (notifyUser) onNotify?.(t('Share link copied'), 'info');
      }
    } catch {
      copiedLink = false;
    }

    if (copiedLink) {
      setCopied(true);
      setPublishNotice(prev => (prev === 'ready_to_copy' ? 'copied' : prev));
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
      // A copy that follows a publish is part of that publish result.
      if (notifyUser) reportPublish('copy_link', 'success', { copied: true });
      return true;
    }

    setCopied(false);
    if (notifyUser) {
      reportPublish('copy_link', 'failure', { copied: false });
      onNotify?.(t('Could not copy share link'), 'error');
    }
    return false;
  }, [onCopyUrl, onNotify, reportPublish, status?.active?.name, status?.title, t, targetKind, title]);

  const runMutation = useCallback(async (op: Exclude<ActiveOp, null>, copyOnSuccess = false) => {
    if (activeOp) return;
    statusGenerationRef.current += 1;
    setActiveOp(op);
    setError(null);
    setPublishNotice(null);
    try {
      if (op === 'stop') {
        const stopped = await webPublishClient.unpublish(targetKind, targetId, { filePath, sourcePath, embedUrl });
        statusGenerationRef.current += 1;
        setStatus(prev => mergePublicationStatus(prev, targetKind, targetId, stopped.publication, prev?.freshness ?? 'unknown'));
        reportPublish('stop', 'success');
        onNotify?.(t('Share link disabled'), 'info');
        return;
      }

      if (targetKind === 'game' && hasPendingRemixSaves(targetId)) {
        await flushPendingRemixSaves(targetId);
      }
      const published = await webPublishClient.publish(targetKind, targetId, {
        filePath,
        sourcePath,
        embedUrl,
        deployMode: op,
        name: title,
      });
      statusGenerationRef.current += 1;
      if (op === 'new_link' || op === 'publish') {
        autoRefreshedKeyRef.current = `${currentTargetKey}:${published.publication.slug}`;
      }
      setStatus(prev =>
        mergePublicationStatus(
          prev,
          targetKind,
          targetId,
          published.publication,
          published.publication.contentFingerprint ? 'fresh' : (prev?.freshness ?? 'unknown'),
        ),
      );

      const copiedLink = Boolean(published.url && copyOnSuccess) && await copyUrl(published.url!, false);
      reportPublish(op, 'success', { copied: copiedLink });
      if (copiedLink) {
        setPublishNotice('copied');
        onNotify?.(t('Deployed and copied share link'), 'info');
      } else if (published.url && copyOnSuccess) {
        setPublishNotice('ready_to_copy');
        onNotify?.(t('Published — click Copy share link'), 'info');
      } else if (op === 'resume') {
        onNotify?.(t('Share link reopened'), 'info');
      } else {
        onNotify?.(t('Cloud preview link updated'), 'info');
      }
    } catch (err) {
      const msg = formatPublishError(err, t('Cloud share operation failed'), t);
      setError(msg);
      const errorKind = webPublishErrorKind(err);
      reportPublish(op, 'failure', { error_kind: errorKind });
      if (errorKind === 'auth_required') {
        void refreshAccount();
      }
      if (errorKind === 'conflict') {
        void refreshStatus(false);
      }
    } finally {
      setActiveOp(null);
    }
  }, [activeOp, copyUrl, currentTargetKey, embedUrl, filePath, onNotify, refreshAccount, refreshStatus, reportPublish, sourcePath, t, targetId, targetKind, title]);

  // Automatically continue deploying as soon as an in-popover OpenDesign sign-in completes for this exact target.
  useEffect(() => {
    const nextState = account?.state;
    const prevState = prevAccountStateRef.current;
    prevAccountStateRef.current = nextState;
    if (nextState === 'signed-in' && prevState && prevState !== 'signed-in') {
      notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed'));
      if (deployAfterSignInTargetRef.current === currentTargetKey) {
        deployAfterSignInTargetRef.current = null;
        void runMutation('publish', true);
      } else if (open) {
        void refreshStatus(false);
      }
    }
  }, [account?.state, currentTargetKey, open, refreshStatus, runMutation]);

  const handleAccountAction = async (action: 'login' | 'cancel') => {
    setAuthBusy(true);
    setError(null);
    const targetAtSignIn = currentTargetKey;
    deployAfterSignInTargetRef.current = action === 'login' ? targetAtSignIn : null;
    const entryId = action === 'login' ? newTrackingId() : undefined;
    if (action === 'login' && entryId) {
      send('ui_click', { page_name: 'creative_studio', area: 'web_publish', element: 'sign_in', publish_target: targetKind, hook_id: publishHookId, entry_id: entryId });
    }
    try {
      const payload = action === 'login' && entryId ? { hookId: publishHookId, entryId } : {};
      const next = await gatewayRequest<AccountSummary>(`settings/account/${action}`, 'POST', payload);
      accountStateRef.current = next.state;
      setAccount(next);
      // The sign-in itself is reported by the connector (account_sign_in_result); this records that it started from sharing.
      reportPublish('sign_in', action === 'cancel' ? 'cancelled' : 'success', {
        accountState: next.state,
        ...(entryId ? { hook_id: publishHookId, entry_id: entryId } : {}),
      });
      notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed'));
      if (action === 'login' && next.state === 'signed-in' && deployAfterSignInTargetRef.current === targetAtSignIn) {
        deployAfterSignInTargetRef.current = null;
        void runMutation('publish', true);
      }
    } catch (err) {
      if (deployAfterSignInTargetRef.current === targetAtSignIn) deployAfterSignInTargetRef.current = null;
      if (action === 'login') reportPublish('sign_in', 'failure', { error_kind: 'other', ...(entryId ? { hook_id: publishHookId, entry_id: entryId } : {}) });
      setError(err instanceof Error ? err.message : t('Could not connect OpenDesign account'));
    } finally {
      setAuthBusy(false);
    }
  };

  const accountResolved = account !== null || status !== null;
  const accountState = resolvedAccountState ?? 'signed-out';
  const signedIn = accountState === 'signed-in';
  const authorizing = accountState === 'authorizing';
  const signInGateReportedRef = useRef(false);
  useEffect(() => {
    if (!open || signedIn) { signInGateReportedRef.current = false; return; }
    if (accountResolved && !authorizing && !signInGateReportedRef.current) {
      signInGateReportedRef.current = true;
      send('surface_view', { page_name: 'creative_studio', area: 'entitlement_gate', element: 'gate_card', hook_id: publishHookId, publish_target: targetKind });
    }
  }, [open, accountResolved, signedIn, authorizing, publishHookId, targetKind]);
  const mutating = activeOp !== null;
  const pub = status?.active ?? null;
  const linkStatus = pub?.status ?? 'none';
  const isPublished = linkStatus === 'published';
  const isStopped = linkStatus === 'stopped';
  const linkAccessOn = isPublished || (linkStatus === 'none' && prepublishEnabled);

  // Stale-while-revalidate remote stats once per open when the cached snapshot is older than 60s.
  useEffect(() => {
    if (!showPlayStats || !open || !signedIn || !isPublished || !pub || mutating) return;
    const refreshKey = `${currentTargetKey}:${pub.slug}`;
    if (autoRefreshedKeyRef.current === refreshKey) return;
    const stale = !pub.statsFetchedAt || Date.now() - pub.statsFetchedAt > 60_000;
    if (!stale) return;
    autoRefreshedKeyRef.current = refreshKey;
    void refreshStatus(true, { silent: true });
  }, [showPlayStats, open, signedIn, isPublished, pub, mutating, currentTargetKey, refreshStatus]);

  const handleToggleLinkAccess = () => {
    if (!signedIn || mutating) return;
    if (isPublished) void runMutation('stop');
    else if (isStopped) void runMutation('resume');
    else setPrepublishEnabled(v => !v);
  };

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  useEffect(() => {
    if (!status) return;
    onStatusChangeRef.current?.(status);
  }, [status]);

  const fileCount = status?.fileCount ?? pub?.fileCount ?? 0;
  const bundledAssetCount = status?.bundledAssetCount ?? pub?.bundledAssetCount ?? 0;
  const optimization = status?.optimization ?? pub?.optimization ?? null;
  const showOptimizationSummary = Boolean(
    optimization && (optimization.originalFileCount > fileCount || optimization.savedBytes >= 1024),
  );
  const triggerPlays = isPublished
    ? (normalizeWebPublishStats(pub?.stats)?.plays ?? triggerPlaysCount ?? 0)
    : !status && typeof triggerPlaysCount === 'number'
      ? triggerPlaysCount
      : 0;
  const triggerLive = isPublished || (!status && typeof triggerPlaysCount === 'number');
  const shareLabel = triggerLabel ?? t('Share');
  const shareQrUrl = useMemo(() => (isPublished && pub?.url ? buildShareQrDataUrl(pub.url) : null), [isPublished, pub?.url]);

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side={side}
      align={align}
      initialFocus={false}
      aria-label={t('Cloud share')}
      className="om-web-publish-popover"
      tooltip={iconOnly ? shareLabel : undefined}
      trigger={iconOnly ? (
        <IconButton
          variant="plain"
          type="button"
          disabled={disabled}
          className={triggerClassName}
          data-active={open || undefined}
          aria-label={shareLabel}
          aria-expanded={open}
          icon={<RemixIcon name={triggerIcon ?? 'share-forward-line'} size={17} />}
        />
      ) : (
        <Button
          variant={compact ? 'plain' : 'ghost'}
          type="button"
          disabled={disabled}
          className={
            triggerClassName
              ? triggerClassName
              : compact
                ? 'om-web-publish-trigger om-web-publish-trigger--compact'
                : 'om-button om-web-publish-trigger'
          }
          data-primary={compact || triggerClassName ? undefined : true}
          data-active={open || undefined}
          data-live={triggerLive || undefined}
          aria-label={shareLabel}
          title={showTriggerTitle ? shareLabel : undefined}
          aria-expanded={open}
        >
          {triggerIcon && <RemixIcon name={triggerIcon} size={14} />}
          <span className="om-web-publish-trigger-label">{shareLabel}</span>
          {showPlayStats && triggerPlays > 0 ? (
            <span className="om-web-publish-trigger-count" data-testid="web-publish-trigger-count">
              {triggerPlays.toLocaleString(locale)}
            </span>
          ) : triggerLive ? (
            <span className="om-web-publish-dot" aria-hidden="true" />
          ) : null}
        </Button>
      )}
    >
      <div className="om-web-publish-head">
        <div className="om-web-publish-head-title">
          <strong>{t('Share')}</strong>
          {isPublished && status?.freshness === 'outdated' && (
            <span className="om-web-publish-freshness" data-state="outdated">
              {t('Changes pending')}
            </span>
          )}
          {isPublished && status?.freshness === 'fresh' && (
            <span className="om-web-publish-freshness" data-state="fresh">
              {t('Up to date')}
            </span>
          )}
        </div>
        <div className="om-web-publish-head-actions">
          <IconButton
            variant="plain"
            className="om-web-publish-head-btn"
            aria-label={t('Refresh status')}
            title={t('Refresh status')}
            disabled={loading || mutating}
            onClick={() => void refreshStatus(true)}
            icon={<RemixIcon name="refresh-line" size={15} className={loading ? 'om-web-publish-spin' : undefined} />}
          />
          <IconButton
            variant="plain"
            className="om-web-publish-head-btn"
            aria-label={t('Close')}
            title={t('Close')}
            onClick={() => setOpen(false)}
            icon={<RemixIcon name="close-line" size={15} />}
          />
        </div>
      </div>

      {signedIn ? (
        <>
          {isStopped && (
            <p className="om-web-publish-banner" role="status">
              {t('The link is disabled. Turn Link access back on to reopen this preview.')}
            </p>
          )}

          <div className="om-web-publish-row">
            <div className="om-web-publish-row-text">
              <strong>{t('Link access')}</strong>
              <span>{targetKind === 'motion'
                ? t('Anyone with the link can watch the video preview in a browser.')
                : t('Recipients can view and play this live preview — not your conversation or code.')}</span>
            </div>
            <Button
              variant="plain"
              type="button"
              role="switch"
              aria-checked={linkAccessOn}
              aria-label={t('Link access')}
              disabled={mutating || (loading && !status)}
              className="om-web-publish-switch"
              onClick={handleToggleLinkAccess}
            >
              <span className="om-web-publish-switch-thumb" aria-hidden="true" />
            </Button>
          </div>

          {isPublished && pub?.url && publishNotice && (
            <div className="om-web-publish-confirm" role="status" data-state={publishNotice}>
              <RemixIcon name="checkbox-circle-line" size={14} />
              <span>
                {publishNotice === 'ready_to_copy'
                  ? t('Published! Click below to copy your share link.')
                  : t('Published and share link copied.')}
              </span>
            </div>
          )}

          {isPublished && pub?.url && (
            <div className="om-web-publish-url-row">
              <RemixIcon name="link" size={13} />
              <span className="om-web-publish-url-text" title={pub.url}>{pub.url}</span>
              <a
                className="om-web-publish-url-open"
                href={pub.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('Open in new window')}
              >
                <RemixIcon name="external-link-line" size={13} />
              </a>
            </div>
          )}

          {showPlayStats && isPublished && pub?.url && (
            <WebPublishStatsStrip stats={pub.stats} isLive />
          )}

          {shareQrUrl && (
            <div className="om-web-publish-qr-card">
              <img
                className="om-web-publish-qr-img"
                src={shareQrUrl}
                alt={t('Scan to play on phone')}
                width={76}
                height={76}
              />
              <div className="om-web-publish-qr-copy">
                <strong>{t('Scan to play on phone')}</strong>
                <span>{t('Scan with your phone camera to open directly')}</span>
              </div>
            </div>
          )}

          {error && (
            <div className="om-web-publish-error" role="alert">
              <RemixIcon name="error-warning-line" size={14} />
              <span>{error}</span>
            </div>
          )}

          <div className="om-web-publish-actions">
            {isPublished && pub?.url ? (
              <>
                <Button
                  variant="ghost"
                  type="button"
                  className="om-button om-web-publish-full"
                  data-primary
                  disabled={mutating}
                  onClick={() => void copyUrl(pub.url!)}
                >
                  <RemixIcon name={copied ? 'check-line' : 'link'} size={15} />
                  <span>{t(copied ? 'Share link copied' : 'Copy share link')}</span>
                </Button>
                <a
                  className="om-web-publish-full om-web-publish-x-link"
                  href={buildShareOnXUrl(pub.url, { title: title || status?.title || pub.name, targetKind })}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <RemixIcon name="share-forward-line" size={15} />
                  <span>{t('Share on X')}</span>
                </a>
                {status?.freshness === 'outdated' && (
                  <Button
                    variant="ghost"
                    type="button"
                    className="om-button om-web-publish-full"
                    disabled={mutating}
                    onClick={() => void runMutation('publish')}
                  >
                    <RemixIcon
                      name={activeOp === 'publish' ? 'loader-4-line' : 'refresh-line'}
                      size={15}
                      className={activeOp === 'publish' ? 'om-web-publish-spin' : undefined}
                    />
                    <span>{t(activeOp === 'publish' ? 'Deploying update…' : 'Update live link')}</span>
                  </Button>
                )}
              </>
            ) : isStopped ? (
              <>
                <Button
                  variant="ghost"
                  type="button"
                  className="om-button om-web-publish-full"
                  data-primary
                  disabled={mutating}
                  onClick={() => void runMutation('resume')}
                >
                  <RemixIcon
                    name={activeOp === 'resume' ? 'loader-4-line' : 'refresh-line'}
                    size={15}
                    className={activeOp === 'resume' ? 'om-web-publish-spin' : undefined}
                  />
                  <span>{t(activeOp === 'resume' ? 'Reopening link…' : 'Reopen share link')}</span>
                </Button>
                <Button
                  variant="ghost"
                  type="button"
                  className="om-button om-web-publish-full"
                  disabled={mutating}
                  onClick={() => void runMutation('new_link', true)}
                >
                  <RemixIcon
                    name={activeOp === 'new_link' ? 'loader-4-line' : 'upload-line'}
                    size={15}
                    className={activeOp === 'new_link' ? 'om-web-publish-spin' : undefined}
                  />
                  <span>{t('Publish new link')}</span>
                </Button>
              </>
            ) : (
              <Button
                variant="ghost"
                type="button"
                className="om-button om-web-publish-full"
                data-primary
                disabled={mutating || loading || !prepublishEnabled}
                onClick={() => void runMutation('publish', true)}
              >
                <RemixIcon
                  name={activeOp === 'publish' ? 'loader-4-line' : 'upload-line'}
                  size={15}
                  className={activeOp === 'publish' ? 'om-web-publish-spin' : undefined}
                />
                <span>{activeOp === 'publish'
                  ? t('Deploying to OpenDesign Cloud…')
                  : targetKind === 'motion' ? t('Publish preview & copy link') : t('Deploy & copy link')}</span>
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="om-web-publish-row-text">
            <strong>{t('Link access')}</strong>
            <span>
              {targetKind === 'motion'
                ? t('Sign in to OpenDesign to publish the video preview and get a share link.')
                : t('Sign in with your OpenDesign account to deploy this interactive preview and generate a shareable cloud link.')}
            </span>
          </div>

          {isPublished && pub?.url && (
            <>
              <div className="om-web-publish-url-row">
                <RemixIcon name="link" size={13} />
                <span className="om-web-publish-url-text" title={pub.url}>{pub.url}</span>
                <a
                  className="om-web-publish-url-open"
                  href={pub.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('Open in new window')}
                >
                  <RemixIcon name="external-link-line" size={13} />
                </a>
              </div>
              <Button
                variant="ghost"
                type="button"
                className="om-button om-web-publish-full"
                onClick={() => void copyUrl(pub.url!)}
              >
                <RemixIcon name={copied ? 'check-line' : 'link'} size={15} />
                <span>{t(copied ? 'Share link copied' : 'Copy share link')}</span>
              </Button>
              <a
                className="om-web-publish-full om-web-publish-x-link"
                href={buildShareOnXUrl(pub.url, { title: title || status?.title || pub.name, targetKind })}
                target="_blank"
                rel="noopener noreferrer"
              >
                <RemixIcon name="share-forward-line" size={15} />
                <span>{t('Share on X')}</span>
              </a>
            </>
          )}

          {authorizing && (
            <div className="om-web-publish-auth-box" role="status">
              <div className="om-web-publish-auth-row">
                <RemixIcon name="loader-4-line" size={14} className="om-web-publish-spin" />
                <span>{t('Complete OpenDesign sign-in in your browser…')}</span>
              </div>
              {account?.userCode && (
                <code className="om-web-publish-auth-code">{account.userCode}</code>
              )}
              {account?.authorizationUrl && (
                <a
                  className="om-web-publish-auth-link"
                  href={account.authorizationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>{t('Open sign-in page')}</span>
                  <RemixIcon name="external-link-line" size={13} />
                </a>
              )}
            </div>
          )}

          {error && (
            <div className="om-web-publish-error" role="alert">
              <RemixIcon name="error-warning-line" size={14} />
              <span>{error}</span>
            </div>
          )}

          <div className="om-web-publish-actions">
            {authorizing ? (
              <Button
                variant="ghost"
                type="button"
                className="om-button om-web-publish-full"
                disabled={authBusy}
                onClick={() => void handleAccountAction('cancel')}
              >
                <span>{t('Cancel sign-in')}</span>
              </Button>
            ) : (
              <>
                <Button
                  variant="ghost"
                  type="button"
                  className="om-button om-web-publish-full"
                  data-primary={!(isPublished && pub?.url) || undefined}
                  disabled={authBusy}
                  onClick={() => void handleAccountAction('login')}
                >
                  <span className="om-opendesign-mark" aria-hidden="true" />
                  <span>
                    {t(accountState === 'reauth-required' ? 'Sign in again with OpenDesign' : 'Sign in with OpenDesign')}
                  </span>
                </Button>
                {onOpenAccount && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-button om-web-publish-full"
                    onClick={() => {
                      send('ui_click', {
                        page_name: 'creative_studio',
                        area: 'web_publish',
                        element: 'open_account_settings',
                        publish_target: targetKind,
                        hook_id: publishHookId,
                      });
                      setOpen(false);
                      onOpenAccount();
                    }}
                  >
                    <span>{t('Open account settings')}</span>
                  </Button>
                )}
              </>
            )}
          </div>
        </>
      )}

      {showOptimizationSummary && optimization && (
        <div className="om-web-publish-opt-summary">
          <RemixIcon name="sparkling-line" size={13} />
          <span>
            {t('Optimized · {from} → {to} files', {
              from: optimization.originalFileCount.toLocaleString(locale),
              to: fileCount.toLocaleString(locale),
            })}
            {optimization.savedBytes >= 1024
              ? ` · ${t('Saved {size}', { size: formatCompactBytes(optimization.savedBytes) })}`
              : ''}
          </span>
        </div>
      )}

      {status && (
        <div className="om-web-publish-meta">
          <span>
            {pub?.workspaceName || status.accountEmail || account?.user?.email || t('OpenDesign Cloud')}
            {pub?.version ? ` · v${pub.version}` : ''}
          </span>
          <span>
            {t('{count} files', { count: fileCount })}
            {bundledAssetCount > 0 ? ` · +${bundledAssetCount}` : ''}
          </span>
        </div>
      )}
    </Popover>
  );
}
