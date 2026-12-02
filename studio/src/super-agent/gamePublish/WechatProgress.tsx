import { Button } from 'open-design-ui/button';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { formatBytes } from './gamePackage';
import { copyGamePublishLink, diagnoseWechatPortFailure, gamePublishActions, wechatPortComplete, type GamePublishSession } from './gamePublishStore';
import { OpenDesignLinkStrip } from './PlatformStepControls';
import { APPID_PATTERN, type WechatConfirmStepKey, type WechatPublishStatus, type WechatStepKey } from './wechatClient';
import './gamePublish.css';

type Notify = (message: string, tone?: 'info' | 'error') => void;

const WECHAT_CONSOLE_HREF = 'https://mp.weixin.qq.com/';
const WECHAT_REGISTER_HREF = 'https://mp.weixin.qq.com/wxopen/waregister?action=step1';
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

function extractAppIdFromFilename(filename: string): string | null {
  const match = /(?:^|[^a-z0-9])(wx[0-9a-f]{16})(?:[^a-z0-9]|$)/i.exec(filename);
  return match ? match[1].toLowerCase() : null;
}

const WECHAT_PANEL_STEPS = [
  { id: 'setup', short: 'Config', title: 'Configure WeChat Mini Game' },
  { id: 'port', short: 'Port', title: 'Port to Mini Game' },
  { id: 'upload', short: 'Preview & upload', title: 'Preview & upload' },
] as const;

const GOING_LIVE_ITEMS: ReadonlyArray<{ key: WechatConfirmStepKey; label: string; hint: string }> = [
  { key: 'category', label: 'Service category', hint: 'Settings → Basic settings → Service category → Games' },
  { key: 'review', label: 'Version review', hint: 'Version management → Submit trial version for review' },
  { key: 'filing', label: 'Filing (owner only)', hint: 'Home page → Mini Program filing (owner ID & face check)' },
  { key: 'release', label: 'Release on WeChat', hint: 'Version management → Release after review & filing pass' },
];

/**
 * Self-contained WeChat Mini Game publish workflow inside the right-hand publish panel.
 * Consolidates WeChat's steps into a clean 3-step numbered stepper (Config → Port → Preview & upload)
 * backed by gateway/wechat-minigame.ts and silent background porting, without touching the chat stream.
 */
export function WechatProgress({ session, accountState, onNotify }: {
  session: GamePublishSession;
  accountState?: AccountSummary['state'];
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const wechat = session.wechat;
  const status = wechat?.status;

  if (!status) {
    return (
      <div className="om-gp-flow">
        <OpenDesignLinkStrip session={session} accountState={accountState} onNotify={onNotify} />
        <div className="om-gp-step-card">
          {wechat?.error ? (
            <div className="om-gp-pkg-body">
              <div className="om-gp-error-card" role="alert">
                <div className="om-gp-error-card-head">
                  <RemixIcon name="alert-fill" size={15} />
                  <strong>{t('Could not read WeChat status')}</strong>
                </div>
                <p className="om-gp-error-card-detail">
                  {t('Could not read the progress from OpenDesign on this computer. Make sure OpenDesign is running. ({message})', { message: wechat.error })}
                </p>
              </div>
              <Button
                variant="plain"
                type="button"
                className="om-gp-secondary om-gp-btn-full"
                onClick={() => void gamePublishActions.refreshWechat(session.artifactId)}
              >
                <RemixIcon name="refresh-line" size={14} />
                <span>{t('Try again')}</span>
              </Button>
            </div>
          ) : (
            <div className="om-gp-pkg-building" role="status">
              <RemixIcon name="loader-4-line" size={16} className="om-gp-spin" />
              <span>{t('Reading the progress')}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  const byKey = new Map(status.steps.map(step => [step.key, step]));
  const stepDone = (key: WechatStepKey) => byKey.get(key)?.status === 'done';

  const setupDone = Boolean(status.appid && status.hasKey && !status.keyRejected && (status.ipCheck?.allowed || stepDone('ip')));
  // The backend marks the port step done without the size estimate; the panel also waits for size to fit
  // (or for the user to let WeChat check the built package) before unlocking preview & upload.
  const portDone = wechatPortComplete(status, wechat?.sizeWarningAccepted)
    || Boolean(stepDone('port') && !status.project?.sizeWarning);
  const uploadDone = Boolean(status.upload?.state === 'done' || status.uploadedVersion || stepDone('upload'));

  const completedFlags = [setupDone, portDone, uploadDone];
  const maxUnlocked = !setupDone ? 0 : !portDone ? 1 : 2;
  const autoStep = !setupDone ? 0 : !portDone ? 1 : 2;
  const activeStep = wechat?.selectedStep !== undefined && wechat.selectedStep <= maxUnlocked
    ? wechat.selectedStep
    : autoStep;

  const progressCaption = t('Step {current} of {total} · {name}', {
    current: activeStep + 1,
    total: WECHAT_PANEL_STEPS.length,
    name: t(WECHAT_PANEL_STEPS[activeStep].title),
  });

  return (
    <div className="om-gp-flow">
      <ol className="om-gp-stepper" role="status" aria-label={progressCaption}>
        {WECHAT_PANEL_STEPS.map((step, index) => {
          const isCurrent = index === activeStep;
          const isDone = completedFlags[index];
          const isUnlocked = index <= maxUnlocked;
          const state = isCurrent ? 'current' : isDone ? 'done' : isUnlocked ? 'unlocked' : 'todo';
          const leftDone = index > 0 && completedFlags[index - 1];
          const rightDone = index < WECHAT_PANEL_STEPS.length - 1 && isDone;
          const canNavigate = !isCurrent && isUnlocked && wechat?.busyAction !== 'port';
          return (
            <li
              key={step.id}
              className="om-gp-stepper-item"
              data-state={state}
              aria-current={isCurrent ? 'step' : undefined}
            >
              {index > 0 && (
                <span
                  className="om-gp-stepper-line"
                  data-side="left"
                  data-done={leftDone || undefined}
                  aria-hidden="true"
                />
              )}
              {index < WECHAT_PANEL_STEPS.length - 1 && (
                <span
                  className="om-gp-stepper-line"
                  data-side="right"
                  data-done={rightDone || undefined}
                  aria-hidden="true"
                />
              )}
              {canNavigate ? (
                <Button
                  variant="plain"
                  type="button"
                  className="om-gp-stepper-btn"
                  title={t(step.title)}
                  onClick={() => gamePublishActions.setWechatStep(session.artifactId, index)}
                >
                  <span className="om-gp-stepper-node" aria-hidden="true">
                    {isDone ? <RemixIcon name="check-line" size={13} /> : index + 1}
                  </span>
                  <span className="om-gp-stepper-label">{t(step.short)}</span>
                </Button>
              ) : (
                <div className="om-gp-stepper-static">
                  <span className="om-gp-stepper-node" aria-hidden="true">
                    {isDone && !isCurrent ? <RemixIcon name="check-line" size={13} /> : index + 1}
                  </span>
                  <span className="om-gp-stepper-label">{t(step.short)}</span>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <OpenDesignLinkStrip session={session} accountState={accountState} onNotify={onNotify} />

      <div className="om-gp-step-card">
        {activeStep === 0 && (
          <WechatSetupCard session={session} status={status} onNotify={onNotify} />
        )}
        {activeStep === 1 && (
          <WechatPortCard session={session} status={status} portDone={portDone} />
        )}
        {activeStep === 2 && (
          <WechatUploadCard session={session} status={status} byKey={byKey} />
        )}
      </div>
    </div>
  );
}

/** Step 1: Unified WeChat setup form (AppID + local .key file + IP allowlist check). */
function WechatSetupCard({ session, status, onNotify }: {
  session: GamePublishSession;
  status: WechatPublishStatus;
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const wechat = session.wechat;
  const [appidInput, setAppidInput] = useState(status.appid ?? '');
  const [pendingKey, setPendingKey] = useState<{ name: string; content: string } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (status.appid && !appidInput) setAppidInput(status.appid);
  }, [status.appid]);

  const trimmed = appidInput.trim();
  const validAppId = APPID_PATTERN.test(trimmed);
  const matchesSavedAppId = Boolean(status.appid && trimmed.toLowerCase() === status.appid.toLowerCase());
  const keyReady = Boolean(matchesSavedAppId && status.hasKey && !status.keyRejected);
  const savedKeyForTypedAppId = Boolean(
    validAppId
    && !matchesSavedAppId
    && (wechat?.savedAppIds ?? []).some(id => id.toLowerCase() === trimmed.toLowerCase()),
  );
  const keySelected = Boolean(keyReady || pendingKey || savedKeyForTypedAppId);
  const canContinue = Boolean(validAppId && keySelected);
  const ipPassed = Boolean(matchesSavedAppId && status.ipCheck?.allowed && !pendingKey);
  const ipBlocked = Boolean(matchesSavedAppId && status.ipCheck && !status.ipCheck.allowed && !pendingKey);
  const savedChoices = (wechat?.savedAppIds ?? []).filter(id => id.toLowerCase() !== trimmed.toLowerCase());
  const busy = Boolean(wechat?.busyAction || wechat?.keySaving);

  const handleCopyIp = async () => {
    const ip = status.ipCheck?.ip;
    if (!ip) return;
    try {
      await navigator.clipboard.writeText(ip);
      onNotify?.(t('IP copied'));
    } catch {
      onNotify?.(t('Could not copy'), 'error');
    }
  };

  const handleContinue = async () => {
    setLocalError(null);
    if (!validAppId) {
      setLocalError(t('The AppID starts with wx and has 18 characters.'));
      return;
    }
    if (pendingKey) {
      const ok = await gamePublishActions.saveWechatKey(session.artifactId, pendingKey.content, trimmed);
      if (!ok) return;
      setPendingKey(null);
    } else if (!matchesSavedAppId) {
      const saved = await gamePublishActions.saveWechatAppId(session.artifactId, trimmed);
      if (!saved) return;
      if (!saved.hasKey || saved.keyRejected) return;
    } else if (ipPassed) {
      gamePublishActions.setWechatStep(session.artifactId, 1);
      return;
    }
    const allowed = await gamePublishActions.checkWechatIp(session.artifactId);
    if (allowed) {
      gamePublishActions.setWechatStep(session.artifactId, 1);
      if (!wechatPortComplete(status, session.wechat?.sizeWarningAccepted)) {
        void gamePublishActions.portWechatGame(session.artifactId);
      }
    }
  };

  return (
    <>
      <div className="om-gp-step-head">
        <strong>{t('Configure WeChat Mini Game')}</strong>
      </div>

      <div className="om-gp-wx-console">
        <a
          className={`${canContinue ? 'om-gp-secondary' : 'om-gp-primary'} om-gp-wx-console-btn`}
          href={WECHAT_CONSOLE_HREF}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>{t('Open WeChat console')}</span>
          <RemixIcon name="external-link-line" size={14} />
        </a>
        {!status.appid && (
          <a className="om-gp-doc-link" href={WECHAT_REGISTER_HREF} target="_blank" rel="noopener noreferrer">
            <span>{t('No account yet? Register a Mini Game')}</span>
            <RemixIcon name="external-link-line" size={12} />
          </a>
        )}
      </div>

      <div className="om-gp-field">
        <span className="om-gp-field-label">{t('AppID')}</span>
        <input
          className="om-gp-input"
          value={appidInput}
          maxLength={24}
          placeholder={t('Starts with wx, 18 characters')}
          onChange={event => {
            setAppidInput(event.target.value);
            setLocalError(null);
          }}
        />
        <p className="om-gp-step-note">
          {t('WeChat console → Management → Development management → Development settings → Developer ID → AppID')}
        </p>
        {savedChoices.length > 0 && (
          <div className="om-gp-wx-saved">
            {savedChoices.slice(0, 3).map(savedId => (
              <Button
                key={savedId}
                variant="plain"
                type="button"
                className="om-gp-chip"
                onClick={() => {
                  setAppidInput(savedId);
                  setLocalError(null);
                  void gamePublishActions.saveWechatAppId(session.artifactId, savedId);
                }}
              >
                {savedId}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="om-gp-field">
        <span className="om-gp-field-label">{t('Upload key')}</span>
        <input
          ref={fileRef}
          type="file"
          accept=".key,.pem,text/plain"
          hidden
          onChange={async event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            const text = await file.text();
            if (!text.includes('-----BEGIN') || !text.includes('PRIVATE KEY-----')) {
              setLocalError(t('Choose the .key private key file downloaded from WeChat console.'));
              return;
            }
            setLocalError(null);
            const extracted = !trimmed ? extractAppIdFromFilename(file.name) : null;
            const targetAppId = validAppId ? trimmed : extracted;
            if (targetAppId) {
              if (extracted) setAppidInput(extracted);
              const ok = await gamePublishActions.saveWechatKey(session.artifactId, text, targetAppId);
              if (ok) setPendingKey(null);
            } else {
              setPendingKey({ name: file.name, content: text });
            }
          }}
        />
        {wechat?.keySaving || keySelected ? (
          <div className="om-gp-surface-row" data-state={keySelected ? 'done' : undefined}>
            {wechat?.keySaving
              ? <RemixIcon name="loader-4-line" size={14} className="om-gp-file-icon om-gp-spin" />
              : <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />}
            <span className="om-gp-surface-row-label">
              {wechat?.keySaving
                ? t('Saving…')
                : pendingKey
                  ? t('Selected {name}', { name: pendingKey.name })
                  : t('Key saved on this computer')}
            </span>
            <Button
              variant="plain"
              type="button"
              className="om-gp-secondary om-gp-btn-sm"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <span>{t('Replace')}</span>
            </Button>
          </div>
        ) : (
          <div className="om-gp-wx-key-picker">
            <Button
              variant="plain"
              type="button"
              className="om-gp-secondary om-gp-wx-key-btn"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <RemixIcon name="upload-2-line" size={14} />
              <span>{t('Choose the .key file')}</span>
            </Button>
          </div>
        )}
        <p className="om-gp-step-note">
          {t('Same page → Code upload key → Generate & download. Saved only on this computer.')}
        </p>
      </div>

      {status.keyRejected && !pendingKey && (
        <div className="om-gp-error-card" role="alert">
          <div className="om-gp-error-card-head">
            <RemixIcon name="alert-fill" size={15} />
            <strong>{t('Upload key rejected')}</strong>
          </div>
          <p className="om-gp-error-card-fix">
            {t('WeChat did not accept the saved key. Choose the .key file for this AppID again.')}
          </p>
        </div>
      )}

      {ipPassed && (
        <div className="om-gp-surface-row" data-state="done">
          <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
          <span className="om-gp-surface-row-label">{t('IP allowlist passed')}</span>
        </div>
      )}

      {ipBlocked && (
        <div className="om-gp-error-card" role="alert">
          <div className="om-gp-error-card-head">
            <RemixIcon name="alert-fill" size={15} />
            <strong>{t('Add this IP to WeChat allowlist')}</strong>
          </div>
          {status.ipCheck?.ip && (
            <div className="om-gp-wx-ip-row">
              <code>{status.ipCheck.ip}</code>
              <Button variant="plain" type="button" className="om-gp-secondary om-gp-btn-sm" onClick={() => void handleCopyIp()}>
                {t('Copy IP')}
              </Button>
            </div>
          )}
          <p className="om-gp-error-card-fix">
            {t('Add this IP in WeChat console under Development settings → IP allowlist, save, then check again.')}
          </p>
        </div>
      )}

      {(localError || wechat?.keyError || wechat?.actionError) && (
        <div className="om-gp-error-card" role="alert">
          <p className="om-gp-error-card-detail">{localError || wechat?.keyError || wechat?.actionError}</p>
        </div>
      )}

      <div className="om-gp-step-actions">
        {ipPassed ? (
          <Button
            variant="plain"
            type="button"
            className="om-gp-primary om-gp-btn-full"
            onClick={() => gamePublishActions.setWechatStep(session.artifactId, 1)}
          >
            {t('Next step')}
          </Button>
        ) : ipBlocked ? (
          <Button
            variant="plain"
            type="button"
            className="om-gp-primary om-gp-btn-full"
            disabled={busy}
            onClick={() => void handleContinue()}
          >
            {wechat?.busyAction === 'ip' && <RemixIcon name="loader-4-line" size={14} className="om-gp-spin" />}
            <span>
              {wechat?.busyAction === 'ip'
                ? t('Checking IP allowlist…')
                : t('I added it, check again')}
            </span>
          </Button>
        ) : (
          <Button
            variant="plain"
            type="button"
            className={`${canContinue ? 'om-gp-primary' : 'om-gp-secondary'} om-gp-btn-full`}
            disabled={!canContinue || busy}
            onClick={() => void handleContinue()}
          >
            {busy && <RemixIcon name="loader-4-line" size={14} className="om-gp-spin" />}
            <span>
              {wechat?.busyAction === 'ip'
                ? t('Checking IP allowlist…')
                : wechat?.keySaving || wechat?.busyAction === 'appid'
                  ? t('Saving…')
                  : t('Next step')}
            </span>
          </Button>
        )}
      </div>
    </>
  );
}

/** Step 2: Silent background Agent porting into `wechat-minigame/`. */
function WechatPortCard({ session, status, portDone }: {
  session: GamePublishSession;
  status: WechatPublishStatus;
  portDone: boolean;
}) {
  const { t } = useI18n();
  const wechat = session.wechat;
  const porting = wechat?.busyAction === 'port';
  const effectiveFailure = wechat?.portFailure
    ?? (!portDone && status.project?.exists ? diagnoseWechatPortFailure(status) : undefined);
  const hasFailure = Boolean(effectiveFailure || wechat?.actionError);
  const isProjectBlocker = effectiveFailure?.kind === 'project';

  return (
    <>
      <div className="om-gp-step-head">
        <strong>{t('Port to Mini Game')}</strong>
      </div>

      {porting ? (
        <div className="om-gp-pkg-adapting" role="status">
          <div className="om-gp-pkg-adapting-head">
            <RemixIcon name="loader-4-line" size={16} className="om-gp-spin" />
            <strong>{t('The Agent is porting the game')}</strong>
            <span className="om-gp-step-eta">{t('Est. 1–5 min')}</span>
            <Button
              variant="plain"
              type="button"
              className="om-gp-secondary om-gp-btn-sm om-gp-adapting-cancel"
              onClick={() => gamePublishActions.cancelWechatPort(session.artifactId)}
            >
              {t('Cancel')}
            </Button>
          </div>
          <p className="om-gp-step-desc">
            {wechat?.portStatusKey
              ? t(wechat.portStatusKey, wechat.portStatusVars)
              : t('Converting game files to a WeChat Mini Game project and running its smoke test in the background. This may take a moment.')}
          </p>
        </div>
      ) : portDone ? (
        <div className="om-gp-pkg-body">
          <div className="om-gp-file-card">
            <RemixIcon name="box-3-line" size={16} className="om-gp-file-icon" />
            <span className="om-gp-file-name">wechat-minigame/</span>
            {status.project && (
              <span className="om-gp-file-size">{formatBytes(status.project.totalBytes)}</span>
            )}
            <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
          </div>
          <div className="om-gp-step-actions">
            <Button
              variant="plain"
              type="button"
              className="om-gp-primary om-gp-btn-full"
              onClick={() => gamePublishActions.setWechatStep(session.artifactId, 2)}
            >
              {t('Continue to next step')}
            </Button>
            <Button
              variant="plain"
              type="button"
              className="om-gp-help-btn"
              onClick={() => void gamePublishActions.portWechatGame(session.artifactId)}
            >
              <RemixIcon name="refresh-line" size={13} />
              <span>{t('Port again')}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="om-gp-pkg-body">
          <p className="om-gp-step-desc">
            {t('A WeChat Mini Game cannot run a web page directly. The Agent rewrites the game into a version Mini Games can run; the gameplay and look stay the same.')}
          </p>
          {hasFailure && (
            <div className="om-gp-error-card" role="alert">
              <div className="om-gp-error-card-head">
                <RemixIcon name="alert-fill" size={15} />
                <strong>{t('Porting failed')}</strong>
              </div>
              <p className="om-gp-error-card-detail">
                {effectiveFailure
                  ? t(effectiveFailure.reasonKey, effectiveFailure.reasonVars)
                  : t(wechat?.actionError ?? '')}
              </p>
              {effectiveFailure?.fixKey && (
                <p className="om-gp-error-card-fix">
                  {t(effectiveFailure.fixKey, effectiveFailure.fixVars)}
                </p>
              )}
            </div>
          )}
          <div className="om-gp-step-actions">
            {isProjectBlocker ? (
              <Button
                variant="plain"
                type="button"
                className="om-gp-primary om-gp-btn-full"
                onClick={() => gamePublishActions.askWechatPortHelp(session.artifactId)}
              >
                <RemixIcon name="sparkling-line" size={14} />
                <span>{t('Ask Agent to help fix')}</span>
              </Button>
            ) : null}
            {isProjectBlocker && status.project?.portReady && status.project.sizeWarning ? (
              <Button
                variant="plain"
                type="button"
                className="om-gp-secondary om-gp-btn-full"
                onClick={() => gamePublishActions.acceptWechatSizeWarning(session.artifactId)}
              >
                <span>{t('Preview anyway (WeChat checks the final size)')}</span>
              </Button>
            ) : null}
            {isProjectBlocker ? null : (
              <Button
                variant="plain"
                type="button"
                className="om-gp-primary om-gp-btn-full"
                onClick={() => void gamePublishActions.portWechatGame(session.artifactId)}
              >
                {hasFailure && <RemixIcon name="refresh-line" size={14} />}
                <span>{hasFailure ? t('Try again') : t('Port to Mini Game')}</span>
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** Step 3: Optional preview QR code + development version upload + trial & going-live guidance. */
function WechatUploadCard({ session, status, byKey }: {
  session: GamePublishSession;
  status: WechatPublishStatus;
  byKey: Map<WechatStepKey, WechatPublishStatus['steps'][number]>;
}) {
  const { t } = useI18n();
  const wechat = session.wechat;
  const uploaded = status.upload?.state === 'done';
  const uploadUnknown = status.upload?.state === 'unknown';
  const [uploadAgain, setUploadAgain] = useState(false);
  const [version, setVersion] = useState(status.nextVersion ?? '1.0.0');
  const [desc, setDesc] = useState(`${session.gameTitle} update`);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (status.nextVersion) setVersion(status.nextVersion);
  }, [status.nextVersion]);

  const creatingPreview = wechat?.busyAction === 'preview';
  const uploading = wechat?.busyAction === 'upload';
  const confirming = wechat?.busyAction === 'confirm';
  const busy = creatingPreview || uploading || confirming;
  const testersDone = byKey.get('testers')?.status === 'done';
  const goLiveDone = GOING_LIVE_ITEMS.filter(item => byKey.get(item.key)?.status === 'done').length;
  const showForm = !uploaded || uploadAgain;

  const handleUpload = async () => {
    const cleanVersion = version.trim();
    if (!VERSION_PATTERN.test(cleanVersion)) {
      setLocalError(t('Use a version like 1.0.0.'));
      return;
    }
    setLocalError(null);
    const ok = await gamePublishActions.uploadWechatVersion(session.artifactId, cleanVersion, desc.trim() || 'OpenDesign upload');
    if (ok) setUploadAgain(false);
  };

  if (uploadUnknown && status.upload) {
    return (
      <>
        <div className="om-gp-step-head">
          <strong>{t('Check in WeChat')}</strong>
        </div>
        <div className="om-gp-error-card" role="alert">
          <p className="om-gp-error-card-detail">
            {t('WeChat did not answer in time for version {version}. Check Version management → Development versions in the WeChat console.', { version: status.upload.version })}
          </p>
        </div>
        <div className="om-gp-step-actions">
          <div className="om-gp-step-actions-row">
            <a className="om-gp-primary om-gp-btn-full" href={WECHAT_CONSOLE_HREF} target="_blank" rel="noopener noreferrer">
              <span>{t('Open WeChat console')}</span>
              <RemixIcon name="external-link-line" size={14} />
            </a>
            <Button
              variant="plain"
              type="button"
              className="om-gp-secondary om-gp-btn-full"
              disabled={confirming}
              onClick={() => void gamePublishActions.confirmWechatUpload(session.artifactId, true)}
            >
              {t('Version {version} is there', { version: status.upload.version })}
            </Button>
          </div>
          <Button
            variant="plain"
            type="button"
            className="om-gp-help-btn"
            disabled={confirming}
            onClick={() => void gamePublishActions.confirmWechatUpload(session.artifactId, false)}
          >
            {t('Not there, upload again')}
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="om-gp-step-head">
        <strong>{showForm ? t('Preview & upload') : t('Trial version and testers')}</strong>
      </div>

      {showForm ? (
        <div className="om-gp-pkg-body">
          <p className="om-gp-step-note">
            {t('Preview code is a temporary QR for self-testing. Upload pushes this build to WeChat console (Development versions, not public yet) so you can set a trial version or submit for review.')}
          </p>
          <label className="om-gp-field">
            <span className="om-gp-field-label">{t('Version')}</span>
            <input
              className="om-gp-input"
              value={version}
              placeholder="1.0.0"
              onChange={event => {
                setVersion(event.target.value);
                setLocalError(null);
              }}
            />
          </label>
          <label className="om-gp-field">
            <span className="om-gp-field-label">{t('Description')}</span>
            <input
              className="om-gp-input"
              value={desc}
              maxLength={200}
              onChange={event => setDesc(event.target.value)}
            />
          </label>
          {creatingPreview ? (
            <div className="om-gp-pkg-building" role="status">
              <RemixIcon name="loader-4-line" size={16} className="om-gp-spin" />
              <span>{t('WeChat is creating the preview code')}</span>
            </div>
          ) : status.preview ? (
            <figure className="om-gp-wx-qr-card">
              <img
                src={`${status.preview.qrcodeUrl}?t=${encodeURIComponent(status.preview.createdAt)}`}
                alt={t('WeChat preview code')}
                width={176}
                height={176}
              />
              <figcaption className="om-gp-step-note">
                {t('Only administrators, developers and testers can open it. It expires.')}
              </figcaption>
            </figure>
          ) : null}
          {(localError || wechat?.actionError) && (
            <div className="om-gp-error-card" role="alert">
              <p className="om-gp-error-card-detail">{localError || t('WeChat said: {message}', { message: wechat?.actionError ?? '' })}</p>
            </div>
          )}
          <div className="om-gp-step-actions">
            <div className="om-gp-step-actions-row">
              <Button
                variant="plain"
                type="button"
                className="om-gp-secondary om-gp-btn-full"
                disabled={busy}
                onClick={() => {
                  setLocalError(null);
                  void gamePublishActions.createWechatPreview(session.artifactId);
                }}
              >
                {creatingPreview && <RemixIcon name="loader-4-line" size={14} className="om-gp-spin" />}
                <span>
                  {creatingPreview
                    ? t('WeChat is creating the preview code')
                    : status.preview
                      ? t('Refresh preview code')
                      : t('Create the preview code')}
                </span>
              </Button>
              <Button
                variant="plain"
                type="button"
                className="om-gp-primary om-gp-btn-full"
                disabled={busy}
                onClick={() => void handleUpload()}
              >
                {uploading && <RemixIcon name="loader-4-line" size={14} className="om-gp-spin" />}
                <span>{uploading ? t('Uploading to WeChat') : t('Upload version {version}', { version: version.trim() || '1.0.0' })}</span>
              </Button>
            </div>
            {uploaded && (
              <Button variant="plain" type="button" className="om-gp-help-btn" onClick={() => setUploadAgain(false)}>
                {t('Back to uploaded version')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="om-gp-pkg-body">
          <div className="om-gp-surface-row" data-state="done">
            <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
            <span className="om-gp-surface-row-label">
              {t('WeChat accepted version {version}', { version: status.uploadedVersion ?? status.upload?.version ?? '1.0.0' })}
            </span>
          </div>

          <ol className="om-gp-step-todo">
            <li>{t('Open the WeChat console and go to Management, then Version management')}</li>
            <li>{t('Set this upload as the trial version and add testers under Member management')}</li>
          </ol>

          <div className="om-gp-step-actions">
            {!testersDone ? (
              <div className="om-gp-step-actions-row">
                <a className="om-gp-primary om-gp-btn-full" href={WECHAT_CONSOLE_HREF} target="_blank" rel="noopener noreferrer">
                  <span>{t('Open WeChat console')}</span>
                  <RemixIcon name="external-link-line" size={14} />
                </a>
                <Button
                  variant="plain"
                  type="button"
                  className="om-gp-secondary om-gp-btn-full"
                  disabled={confirming}
                  onClick={() => void gamePublishActions.confirmWechatStep(session.artifactId, 'testers')}
                >
                  {t('I set it as the trial version')}
                </Button>
              </div>
            ) : (
              <>
                <a className="om-gp-primary om-gp-btn-full" href={WECHAT_CONSOLE_HREF} target="_blank" rel="noopener noreferrer">
                  <span>{t('Open WeChat console')}</span>
                  <RemixIcon name="external-link-line" size={14} />
                </a>
                <div className="om-gp-surface-row" data-state="done">
                  <RemixIcon name="checkbox-circle-fill" size={14} className="om-gp-file-ok" />
                  <span className="om-gp-surface-row-label">{t('Main steps done. Testers can play it now')}</span>
                </div>
              </>
            )}
            <Button variant="plain" type="button" className="om-gp-help-btn" onClick={() => setUploadAgain(true)}>
              {t('Upload a new version')}
            </Button>
          </div>

          <details className="om-gp-wx-golive">
            <summary>
              <span>{t('Going live (optional)')}</span>
              <span className="om-gp-wx-golive-count">{goLiveDone}/{GOING_LIVE_ITEMS.length}</span>
            </summary>
            <ul className="om-gp-wx-golive-list">
              {GOING_LIVE_ITEMS.map(item => {
                const itemDone = byKey.get(item.key)?.status === 'done';
                return (
                  <li key={item.key} className="om-gp-wx-golive-item" data-done={itemDone || undefined}>
                    <div className="om-gp-wx-golive-copy">
                      <strong>{t(item.label)}</strong>
                      <span>{t(item.hint)}</span>
                    </div>
                    {itemDone ? (
                      <RemixIcon name="checkbox-circle-fill" size={15} className="om-gp-file-ok" />
                    ) : (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-gp-secondary om-gp-btn-sm"
                        disabled={confirming}
                        onClick={() => void gamePublishActions.confirmWechatStep(session.artifactId, item.key)}
                      >
                        {t('Done')}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>
        </div>
      )}
    </>
  );
}

/**
 * A published OpenDesign link as two actions, Open (new tab) and Copy link (the full URL). The URL itself is never
 * shown as text.
 */
export function CompactLink({ url, accountState, onNotify }: {
  url: string;
  accountState?: AccountSummary['state'];
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const { t } = useI18n();
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  return (
    <span className="om-gp-compact-link">
      <span className="om-gp-compact-link-row">
        <a className="om-gp-text-btn" href={full} target="_blank" rel="noopener noreferrer">{t('Open')}</a>
        <Button variant="plain" type="button" className="om-gp-text-btn" onClick={() => void copyGamePublishLink(full, onNotify, t, accountState)}>{t('Copy link')}</Button>
      </span>
    </span>
  );
}

/** QR code for the OpenDesign game link. */
export function LinkQr({ url, size = 132 }: { url: string; size?: number }) {
  const { t } = useI18n();
  const src = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(url);
    code.make();
    return code.createDataURL(4, 8);
  }, [url]);
  return (
    <figure className="om-gp-qr-real" style={{ width: size }}>
      <img src={src} alt={t('QR code for the game link')} width={size} height={size} />
      <figcaption className="om-gp-muted">{t('Scan with WeChat to open the game in WeChat')}</figcaption>
    </figure>
  );
}
