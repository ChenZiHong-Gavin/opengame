import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { isDesktopApp } from '../utils/platformHost';
import { gatewayRequest } from './gatewayClient';

export const SOURCE_UPDATE_COMMAND = 'npm run update';
const DISMISSED_COMMIT_SESSION_KEY = 'om.source-update.dismissed.v1';

export interface SourceUpdateStatusResponse {
  status:
    | 'disabled'
    | 'unsupported'
    | 'non_target_branch'
    | 'skipped_ttl'
    | 'up_to_date'
    | 'update_available'
    | 'check_failed';
  checked?: boolean;
  updateAvailable: boolean;
  reason?: string;
  branch?: string;
  currentCommit?: string;
  remoteCommit?: string;
  lastCheckedAt?: number;
  error?: string;
}

export interface SourceUpdateApplyResponse {
  status:
    | 'disabled'
    | 'unsupported'
    | 'non_target_branch'
    | 'dirty_worktree'
    | 'non_fast_forward'
    | 'up_to_date'
    | 'updated'
    | 'failed_rolled_back'
    | 'failed';
  updated: boolean;
  restartRequired?: boolean;
  previousCommit?: string;
  currentCommit?: string;
  error?: string;
}

function readDismissedToken(): string | null {
  try {
    return typeof sessionStorage !== 'undefined'
      ? sessionStorage.getItem(DISMISSED_COMMIT_SESSION_KEY)
      : null;
  } catch {
    return null;
  }
}

function writeDismissedToken(token: string): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(DISMISSED_COMMIT_SESSION_KEY, token);
    }
  } catch {
    /* ignore storage errors */
  }
}

function shortCommit(hash: string | undefined): string {
  return typeof hash === 'string' && hash.trim() ? hash.trim().slice(0, 7) : '';
}

function hasPendingSourceUpdate(
  result: SourceUpdateStatusResponse | null | undefined,
): result is SourceUpdateStatusResponse {
  if (!result || typeof result !== 'object') return false;
  if (result.updateAvailable === true) return true;
  if (result.status !== 'skipped_ttl') return false;
  const current = result.currentCommit?.trim();
  const remote = result.remoteCommit?.trim();
  return Boolean(current && remote && current !== remote);
}

function copyTextFallback(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function SourceUpdateNotice({
  onNotify,
}: {
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const { t } = useI18n();
  const desktopApp = isDesktopApp();
  const [status, setStatus] = useState<SourceUpdateStatusResponse | null>(null);
  const [dismissedToken, setDismissedToken] = useState<string | null>(() => readDismissedToken());
  const [phase, setPhase] = useState<'idle' | 'applying' | 'applied'>('idle');
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (desktopApp) return;
    let cancelled = false;
    void gatewayRequest<SourceUpdateStatusResponse>('update/status?automatic=1')
      .then(result => {
        if (!cancelled && hasPendingSourceUpdate(result)) {
          setStatus(result);
        }
      })
      .catch(() => {
        /* Ignore unreachable or unsupported local update endpoints. */
      });
    return () => {
      cancelled = true;
    };
  }, [desktopApp]);

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, []);

  const handleApply = useCallback(async () => {
    if (phase !== 'idle') return;
    setPhase('applying');
    try {
      const outcome = await gatewayRequest<SourceUpdateApplyResponse>('update/apply', 'POST');
      if (outcome?.updated || outcome?.status === 'up_to_date') {
        setPhase('applied');
        onNotify?.(t('Updated to the latest version. Restart the local server to finish.'), 'info');
        return;
      }
      setPhase('idle');
      onNotify?.(
        t('Could not apply update automatically. Copy and run "{command}" in your checkout.', {
          command: SOURCE_UPDATE_COMMAND,
        }),
        'error',
      );
    } catch {
      setPhase('idle');
      onNotify?.(
        t('Could not apply update automatically. Copy and run "{command}" in your checkout.', {
          command: SOURCE_UPDATE_COMMAND,
        }),
        'error',
      );
    }
  }, [onNotify, phase, t]);

  const handleCopyCommand = useCallback(async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(SOURCE_UPDATE_COMMAND);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      ok = copyTextFallback(SOURCE_UPDATE_COMMAND);
    }
    if (!ok) return;
    setCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(false);
    }, 2000);
    onNotify?.(t('Copied update command: {command}', { command: SOURCE_UPDATE_COMMAND }), 'info');
  }, [onNotify, t]);

  if (desktopApp || !hasPendingSourceUpdate(status)) return null;

  const updateToken = status.remoteCommit || 'available';
  if (phase !== 'applied' && dismissedToken === updateToken) return null;

  const fromHash = shortCommit(status.currentCommit);
  const toHash = shortCommit(status.remoteCommit);
  const versionDetail = fromHash && toHash ? `${fromHash} → ${toHash}` : toHash || undefined;

  return (
    <div
      className="om-header-update-notice"
      role="status"
      aria-live="polite"
      aria-label={t('Local update notice')}
      data-phase={phase}
    >
      <Tooltip label={versionDetail ? `${t('Update available')} (${versionDetail})` : t('Update available')} side="bottom">
        <span className="om-header-update-label">
          <RemixIcon
            name={phase === 'applied' ? 'check-line' : 'arrow-up-line'}
            size={14}
            className="om-header-update-icon"
          />
          <span className="om-header-update-text">
            {phase === 'applied' ? t('Restart to apply') : t('Update available')}
          </span>
        </span>
      </Tooltip>

      {phase !== 'applied' && (
        <Button
          variant="plain"
          type="button"
          className="om-header-update-action"
          data-busy={phase === 'applying' || undefined}
          disabled={phase === 'applying'}
          onClick={() => void handleApply()}
        >
          {phase === 'applying' && <RemixIcon name="loader-4-line" size={12} className="om-header-update-spin" />}
          <span>{phase === 'applying' ? t('Updating…') : t('Update')}</span>
        </Button>
      )}

      <Tooltip label={`${t('Copy update command')} (${SOURCE_UPDATE_COMMAND})`} side="bottom">
        <IconButton
          variant="plain"
          type="button"
          className="om-header-update-icon-btn"
          aria-label={t('Copy update command')}
          onClick={() => void handleCopyCommand()}
          icon={<RemixIcon name={copied ? 'check-line' : 'file-copy-line'} size={13} />}
        />
      </Tooltip>

      <IconButton
        variant="plain"
        type="button"
        className="om-header-update-icon-btn"
        aria-label={t('Dismiss')}
        onClick={() => {
          writeDismissedToken(updateToken);
          setDismissedToken(updateToken);
          if (phase === 'applied') setStatus(null);
        }}
        icon={<RemixIcon name="close-line" size={13} />}
      />
    </div>
  );
}
