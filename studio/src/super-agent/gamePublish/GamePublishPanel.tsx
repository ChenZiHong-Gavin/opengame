import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useAccountSummary } from '../../motion/AccountSettings';
import { BLACK_FRIDAY_CAMPAIGN, campaignPricingUrl, newCampaignEntryId, useBlackFridayActive } from '../../motion/campaignAttribution';
import { routeUpgradeClick } from '../../motion/upgradeRouting';
import { readAccountPlan, useCheckoutReturnRefresh } from '../../motion/entitlementAttribution';
import { reportEntitlementGateClick, reportEntitlementGateView } from '../../motion/pageTracking';
import { gamePublishActions, useGamePublishSession, type GamePublishSession } from './gamePublishStore';
import { GAME_PUBLISH_PLATFORMS, sessionPublishPlatform, type GamePublishPlatformId } from './platforms';
import { PLAYABLE_NETWORKS, type PlayableNetworkId } from './playableNetworks';
import { chinaPublishPlatformIds, resolvePublishMarket, visiblePublishPlatformIds } from './publishAudience';
import { ChoiceTiles } from '../../components/ui/ChoiceTiles';
import { PlatformIcon } from '../../../../packages/design-system/react/PlatformIcon';
import { CompactLink, WechatProgress } from './WechatProgress';
import { PlatformStepFlow } from './PlatformStepControls';
import { useOpenDesignPublishSignIn } from './useOpenDesignPublishSignIn';
import { reportGamePublishClick } from './gamePublishTracking';
import { GameShareStatsCard } from '../../components/GameShareStatsCard';
import { webPublishClient } from '../../components/webPublishClient';
import type { WebPublishStatusResponse } from '../../../../shared/web-publish';
import type { GameComplianceAuditSummary } from '../../../../shared/game-contract';
import './gamePublish.css';

type Notify = (message: string, tone?: 'info' | 'error') => void;

/**
 * Right-hand publish panel, docked inside the Artifact viewer next to the game preview.
 * Fixed position and height; all platforms (including WeChat Mini Game) run end-to-end inside this panel
 * without polluting the conversation stream.
 */
export function GamePublishPanel({
  artifactId,
  coverUrl,
  presentation = 'drawer',
  shareStatus,
  onShareStatusChange,
  onOpenShare,
  onNotify,
}: {
  artifactId: string;
  coverUrl?: string;
  presentation?: 'drawer' | 'studio';
  shareStatus?: WebPublishStatusResponse | null;
  onShareStatusChange?: (next: WebPublishStatusResponse | null) => void;
  onOpenShare?: () => void;
  onNotify?: Notify;
}) {
  const { t, locale, localeExplicit } = useI18n();
  const { account, error: accountError } = useAccountSummary();
  const { startSignIn: startCardSignIn } = useOpenDesignPublishSignIn(artifactId, onNotify, 'game_publish_panel_signin', false);
  const session = useGamePublishSession(artifactId);
  const [localShareStatus, setLocalShareStatus] = useState<WebPublishStatusResponse | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const [showChinaPlatforms, setShowChinaPlatforms] = useState(false);

  const effectiveShareStatus = shareStatus !== undefined ? shareStatus : localShareStatus;
  const onShareStatusChangeRef = useRef(onShareStatusChange);
  onShareStatusChangeRef.current = onShareStatusChange;
  const handleShareStatusChange = (next: WebPublishStatusResponse | null) => {
    if (onShareStatusChangeRef.current) {
      onShareStatusChangeRef.current(next);
    } else {
      setLocalShareStatus(next);
    }
  };

  useEffect(() => {
    setLocalShareStatus(null);
  }, [session?.gameId]);

  useEffect(() => {
    if (!session?.link || !session.linkUrl || effectiveShareStatus?.active?.status === 'published') return;
    if (typeof webPublishClient.getStatus !== 'function') return;
    let cancelled = false;
    void webPublishClient.getStatus('game', session.gameId, {
      title: session.gameTitle,
      refresh: false,
    }).then(next => {
      if (!cancelled) {
        if (onShareStatusChangeRef.current) onShareStatusChangeRef.current(next);
        else setLocalShareStatus(next);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [effectiveShareStatus?.active?.status, session?.gameId, session?.gameTitle, session?.link, session?.linkUrl]);

  useEffect(() => {
    setCoverFailed(false);
  }, [coverUrl]);

  // Resolve any deferred OpenDesign link decision once the account summary resolves or fails, even after panel reopen.
  useEffect(() => {
    if (!session?.linkDeferred || (!account && !accountError)) return;
    gamePublishActions.resolveDeferredLink(artifactId, account?.state === 'signed-in');
  }, [account, accountError, artifactId, session?.linkDeferred]);

  if (!session?.open) return null;
  const resolvedAccountState = effectiveShareStatus?.accountState ?? account?.state;
  const platform = sessionPublishPlatform(session);
  const platformTitle = platform && session.network ? t('{name} playable ad', { name: platform.name }) : platform ? t(platform.name) : '';
  const close = () => gamePublishActions.close(artifactId);

  const header = (title: string, back?: { label: string; onClick: () => void }) => (
    <header className="om-gp-head">
      {back && (
        <Button variant="plain" type="button" className="om-gp-back" onClick={back.onClick}>
          <RemixIcon name="arrow-left-s-line" size={15} />
          <span>{back.label}</span>
        </Button>
      )}
      <h2 className="om-gp-title">{title}</h2>
      <Button variant="plain" type="button" className="om-gp-close" aria-label={t('Close')} onClick={close}>
        <RemixIcon name="close-line" size={16} />
      </Button>
    </header>
  );

  const choose = (id: GamePublishPlatformId, network?: PlayableNetworkId) => {
    reportGamePublishClick('choose_platform', id);
    const options = !account && !accountError ? { deferLink: true, network } : { signedIn: account?.state === 'signed-in', network };
    gamePublishActions.choose(artifactId, id, options);
  };

  // Same tiles as the video export panel: one square per platform with its mark. OpenDesign is not a tile: it is the
  // checked-by-default line under them (OpenDesignChoice), and every platform picked above also gets its link.
  // Playable ads are one tile per ad network, so each network's package rules are reached in one click.
  type Tile = { value: string; label: string; icon: ReactNode };
  const tileIcon = (item: { icon?: Parameters<typeof PlatformIcon>[0]['platform']; badge: string }) => item.icon
    ? <PlatformIcon platform={item.icon} />
    : <span className="om-platform-icon om-gp-badge" aria-hidden="true">{item.badge}</span>;
  const tileGroup = (title: string, options: Tile[], onPick: (value: string) => void) => (
    <section className="om-gp-platform-group" aria-label={title}>
      <h3 className="om-gp-platform-group-title">{title}</h3>
      <ChoiceTiles<string>
        label={title}
        value=''
        className="om-gp-platforms"
        options={options}
        onChange={value => { if (value) onPick(value); }}
      />
    </section>
  );

  const market = resolvePublishMarket(locale, { localeExplicit });
  const visibleIds = new Set(visiblePublishPlatformIds(market));
  const enabled = GAME_PUBLISH_PLATFORMS.filter(item => visibleIds.has(item.id));
  const chinaIds = market === 'global' ? new Set(chinaPublishPlatformIds()) : null;
  const hiddenChinaPlatforms = chinaIds ? GAME_PUBLISH_PLATFORMS.filter(item => chinaIds.has(item.id)) : [];
  const tiles = (
    <>
      {tileGroup(t('Game platforms'), enabled.map(item => ({ value: item.id, label: t(item.name), icon: tileIcon(item) })), value => choose(value as GamePublishPlatformId))}
      {tileGroup(t('Playable ad networks'), PLAYABLE_NETWORKS.map(network => ({ value: network.id, label: network.short ?? network.name, icon: tileIcon(network) })), value => choose('playable-ad', value as PlayableNetworkId))}
      {hiddenChinaPlatforms.length > 0 && (
        <div className="om-gp-china-disclosure">
          <Button
            variant="plain"
            type="button"
            className="om-gp-china-toggle"
            aria-expanded={showChinaPlatforms}
            onClick={() => setShowChinaPlatforms(prev => !prev)}
          >
            {showChinaPlatforms
              ? t('Hide China platforms')
              : t('Show China platforms ({count})', { count: hiddenChinaPlatforms.length })}
          </Button>
          {showChinaPlatforms && tileGroup(
            t('China platforms'),
            hiddenChinaPlatforms.map(item => ({ value: item.id, label: t(item.name), icon: tileIcon(item) })),
            value => choose(value as GamePublishPlatformId),
          )}
        </div>
      )}
    </>
  );

  let body: ReactNode;
  let foot: ReactNode;
  let head: ReactNode;

  const isChinaStorePlatform = Boolean(
    platform && ['wechat', 'douyin-minigame', 'taptap', 'qq', 'xiaohongshu', 'douyin'].includes(platform.id),
  );

  if (platform?.id === 'wechat' && session.view !== 'list') {
    // WeChat Mini Game runs end-to-end inside the right-hand publish panel (3-step stepper).
    head = header(platformTitle, { label: t('Platforms'), onClick: () => gamePublishActions.showList(artifactId) });
    body = (
      <>
        <GameComplianceBanner artifactId={session.artifactId} gameId={session.gameId} chinaStore />
        <WechatProgress session={session} accountState={resolvedAccountState} onNotify={onNotify} />
      </>
    );
    foot = (
      <>
        <Button variant="plain" type="button" className="om-gp-secondary" onClick={close}>{t('Hide for now')}</Button>
        <span className="om-gp-spacer" />
      </>
    );
  } else if (session.view === 'list' || !platform) {
    head = header(t('Choose a platform'));
    body = (
      <>
        <div className="om-gp-hero">
          {coverUrl && !coverFailed ? (
            <img src={coverUrl} alt="" onError={() => setCoverFailed(true)} />
          ) : (
            <span className="om-gp-hero-placeholder"><RemixIcon name="gamepad-line" size={22} /></span>
          )}
          <div>
            <strong>{session.gameTitle}</strong>
            <p>{t('Pick one to start. Steps are shown one at a time.')}</p>
          </div>
        </div>
        <GameComplianceBanner artifactId={session.artifactId} gameId={session.gameId} />
        {session.link && (
          <GameShareStatsCard
            gameId={session.gameId}
            gameTitle={session.gameTitle}
            status={effectiveShareStatus}
            onStatusChange={handleShareStatusChange}
            onOpenShare={() => {
              if (onOpenShare) {
                onOpenShare();
                return;
              }
              const isSignedOut = effectiveShareStatus
                ? !effectiveShareStatus.accountSignedIn
                : Boolean(account && account.state !== 'signed-in');
              if (isSignedOut) {
                void startCardSignIn();
                return;
              }
              const deployMode = effectiveShareStatus?.active?.status === 'stopped' ? 'resume' : 'publish';
              const accountState = effectiveShareStatus?.accountState ?? account?.state;
              void gamePublishActions.publishLink(session.artifactId, deployMode, { accountState });
            }}
            onNotify={onNotify}
          />
        )}
        {tiles}
        <OpenDesignChoice
          session={session}
          shareStatus={effectiveShareStatus}
          onOpenShare={onOpenShare}
          onNotify={onNotify}
        />
      </>
    );
  } else {
    // All 7 non-WeChat platforms run end-to-end inside the right-hand publish panel.
    head = header(platformTitle, { label: t('Platforms'), onClick: () => gamePublishActions.showList(artifactId) });
    body = (
      <>
        {isChinaStorePlatform && (
          <GameComplianceBanner artifactId={session.artifactId} gameId={session.gameId} chinaStore />
        )}
        <PlatformStepFlow session={session} accountState={resolvedAccountState} onNotify={onNotify} />
      </>
    );
    foot = session.view === 'result' ? (
      <>
        <Button variant="plain" type="button" className="om-gp-secondary" onClick={() => gamePublishActions.showList(artifactId)}>{t('Publish to another platform')}</Button>
        <span className="om-gp-spacer" />
        <Button variant="plain" type="button" className="om-gp-secondary" onClick={close}>{t('Close')}</Button>
      </>
    ) : (
      <>
        <Button variant="plain" type="button" className="om-gp-secondary" onClick={close}>{t('Hide for now')}</Button>
        <span className="om-gp-spacer" />
      </>
    );
  }

  return (
    <aside className="om-gp-panel" data-presentation={presentation} aria-label={t('Publish panel')}>
      {head}
      <div className="om-gp-body">{body}</div>
      {foot && <footer className="om-gp-foot">{foot}</footer>}
    </aside>
  );
}

const TEMPLATE_RESIDUE_REASONS = new Set([
  'built-in-template-uncached',
  'cocos-runtime-dir',
  'cocos-uuid-asset-bundles',
  'cocos-src-scaffolding',
  'cocos-application-bootstrap',
  'cocos-settings-signature',
  'sharded-binary-chunks',
  'compiled-third-party-wasm',
  'unity-webgl-build',
  'other-compiled-engine',
  'minified-non-vendor-bundle',
  'html-engine-container',
  'sha256-exact-duplicate',
  'ast-structural-clone',
  'image-perceptual-clone',
]);

const FONT_RISK_REASONS = new Set([
  'external-web-font',
  'unlicensed-font-binary',
  'sharded-unlicensed-font',
  'missing-font-license-notice',
]);

const EXTERNAL_CDN_REASONS = new Set([
  'unauthorized-external-cdn-or-sdk',
  'external-runtime-url',
  'third-party-sdk-bundle',
]);

const IP_RISK_REASONS = new Set([
  'protected-ip-in-path',
  'protected-ip-in-content',
]);

const CHINA_STORE_REASONS = new Set([
  'missing-health-game-notice',
  'missing-cadpa-age-rating',
  'insufficient-simplified-chinese-ui',
  'forbidden-real-currency-symbol',
  'forbidden-inducement-copy',
  'wechat-package-exceeds-4mb',
  'wechat-invalid-game-json',
  'wechat-missing-capsule-safe-area',
  'wechat-missing-hide-show-lifecycle',
  'wechat-missing-audio-interruption',
  'wechat-missing-splash-compliance',
]);

function complianceSummaryMessageKey(audit: GameComplianceAuditSummary): string {
  const reasons = Array.isArray(audit.reasons) ? audit.reasons : [];
  if (audit.status === 'template-risk') {
    if (reasons.some(r => TEMPLATE_RESIDUE_REASONS.has(r))) {
      return 'Template assets detected — high store rejection risk';
    }
    if (reasons.some(r => FONT_RISK_REASONS.has(r))) {
      return 'Unlicensed or external web fonts detected';
    }
    if (reasons.some(r => EXTERNAL_CDN_REASONS.has(r))) {
      return 'External CDN or third-party SDK detected';
    }
    if (reasons.some(r => IP_RISK_REASONS.has(r))) {
      return 'Protected IP or brand term detected';
    }
    return 'Template assets detected — high store rejection risk';
  }
  if (reasons.some(r => CHINA_STORE_REASONS.has(r))) {
    return 'Missing China store notice & age rating';
  }
  return 'Store technical readiness issues found';
}

/**
 * Publish-time copyright & compliance check strip:
 * 1) Runs general copyright/template/font checks on the platform list, and adds China store compliance
 *    only when targeting China store channels (`chinaStore=true`);
 * 2) Maps alert copy directly from backend `audit.reasons`, surfaces errors cleanly, and supports refresh/retry;
 * 3) Stays 100% non-blocking so all platform tiles and publish steps remain usable in parallel.
 */
function GameComplianceBanner({
  artifactId,
  gameId,
  chinaStore = false,
}: {
  artifactId: string;
  gameId: string;
  chinaStore?: boolean;
}) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'done' | 'error'>('idle');
  const [audit, setAudit] = useState<GameComplianceAuditSummary | null>(null);
  const [sent, setSent] = useState(false);
  const [runSeq, setRunSeq] = useState(0);
  const sentResetRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (sentResetRef.current !== null) {
        window.clearTimeout(sentResetRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setAudit(null);
    setSent(false);
    if (sentResetRef.current !== null) {
      window.clearTimeout(sentResetRef.current);
      sentResetRef.current = null;
    }
    if (!gameId || typeof fetch !== 'function') {
      setPhase('idle');
      return;
    }
    const controller = new AbortController();
    setPhase('scanning');

    const params = new URLSearchParams();
    if (chinaStore) params.set('chinaStore', '1');
    if (runSeq > 0) params.set('refresh', '1');
    const query = params.toString();
    const url = `/motion-api/games/${encodeURIComponent(gameId)}/compliance-audit${query ? `?${query}` : ''}`;

    void fetch(url, { signal: controller.signal })
      .then(async res => {
        if (!res.ok) return null;
        try {
          return (await res.json()) as GameComplianceAuditSummary | null;
        } catch {
          return null;
        }
      })
      .then((data: GameComplianceAuditSummary | null) => {
        if (cancelled) return;
        if (!data || typeof data.status !== 'string') {
          setPhase('error');
          return;
        }
        setAudit(data);
        setPhase('done');
      })
      .catch(() => {
        if (!cancelled) setPhase('error');
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [gameId, chinaStore, runSeq]);

  if (phase === 'idle') return null;

  if (phase === 'scanning') {
    return (
      <div
        className="om-gp-compliance om-gp-compliance-scanning"
        data-tone="scanning"
        data-testid="game-publish-compliance-banner"
        role="status"
      >
        <RemixIcon name="loader-4-line" size={15} className="om-gp-compliance-spin" />
        <div className="om-gp-compliance-copy">
          <strong>{t('Checking copyright and store compliance…')}</strong>
        </div>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div
        className="om-gp-compliance om-gp-compliance-error"
        data-tone="error"
        data-testid="game-publish-compliance-banner"
        role="status"
      >
        <RemixIcon name="error-warning-line" size={15} className="om-gp-compliance-icon" />
        <span className="om-gp-compliance-clean-text">{t('Compliance check unavailable')}</span>
        <Button
          variant="plain"
          type="button"
          className="om-gp-compliance-recheck"
          aria-label={t('Re-check')}
          title={t('Re-check')}
          onClick={() => setRunSeq(n => n + 1)}
        >
          <RemixIcon name="refresh-line" size={13} />
        </Button>
      </div>
    );
  }

  if (!audit) return null;

  if (audit.status === 'clean') {
    return (
      <div
        className="om-gp-compliance om-gp-compliance-clean"
        data-tone="success"
        data-testid="game-publish-compliance-banner"
      >
        <RemixIcon name="shield-check-line" size={15} className="om-gp-compliance-icon" />
        <span className="om-gp-compliance-clean-text">{t('Passed copyright & store compliance check')}</span>
        <Button
          variant="plain"
          type="button"
          className="om-gp-compliance-recheck"
          aria-label={t('Re-check')}
          title={t('Re-check')}
          onClick={() => setRunSeq(n => n + 1)}
        >
          <RemixIcon name="refresh-line" size={13} />
        </Button>
      </div>
    );
  }

  const isTemplateRisk = audit.status === 'template-risk';
  const messageKey = complianceSummaryMessageKey(audit);
  return (
    <div
      className="om-gp-compliance om-gp-compliance-alarm"
      data-tone={isTemplateRisk ? 'danger' : 'warning'}
      data-testid="game-publish-compliance-banner"
      role="alert"
    >
      <div className="om-gp-compliance-top">
        <div className="om-gp-compliance-headline">
          <span className="om-gp-compliance-badge">
            <span className="om-gp-compliance-beacon" aria-hidden="true" />
            <RemixIcon name="alert-fill" size={12} />
            <span>{isTemplateRisk ? t('Copyright Risk Alert') : t('Store Compliance Warning')}</span>
          </span>
          <strong className="om-gp-compliance-msg">{t(messageKey)}</strong>
        </div>
        <Button
          variant="plain"
          type="button"
          className="om-gp-compliance-recheck"
          aria-label={t('Re-check')}
          title={t('Re-check')}
          onClick={() => setRunSeq(n => n + 1)}
        >
          <RemixIcon name="refresh-line" size={13} />
        </Button>
      </div>
      <Button
        variant="plain"
        type="button"
        className="om-gp-compliance-btn"
        data-tone={isTemplateRisk ? 'danger' : 'warning'}
        disabled={sent}
        onClick={() => {
          setSent(true);
          if (sentResetRef.current !== null) window.clearTimeout(sentResetRef.current);
          sentResetRef.current = window.setTimeout(() => {
            sentResetRef.current = null;
            setSent(false);
          }, 4000);
          gamePublishActions.requestComplianceUpgrade(
            artifactId,
            isTemplateRisk ? 'template-risk' : 'needs-compliance',
            { chinaStore, reasons: audit.reasons },
          );
        }}
      >
        {sent ? (
          <>
            <RemixIcon name="check-line" size={14} />
            <span>{t('Sent to Agent')}</span>
          </>
        ) : (
          <>
            <RemixIcon name={isTemplateRisk ? 'alert-fill' : 'sparkling-line'} size={14} />
            <span>{isTemplateRisk ? t('Upgrade to original version') : t('Auto-fix compliance items')}</span>
          </>
        )}
      </Button>
    </div>
  );
}

/**
 * OpenDesign, one small line under the platform tiles, checked by default: every platform picked above also
 * publishes the OpenDesign play link. "Only OpenDesign" publishes the link on its own.
 * Adds direct sign-in hook for guests and Unlisted (Go+) upgrade hook for Free users with full attribution.
 */
function OpenDesignChoice({
  session,
  shareStatus,
  onOpenShare,
  onNotify,
}: {
  session: GamePublishSession;
  shareStatus?: WebPublishStatusResponse | null;
  onOpenShare?: () => void;
  onNotify?: Notify;
}) {
  const { locale, t } = useI18n();
  const { account, signedIn, authorizing, signingIn, startSignIn: startPanelSignIn } = useOpenDesignPublishSignIn(session.artifactId, onNotify, 'game_publish_panel_signin', false);
  const campaign = useBlackFridayActive();
  const [upgradeEntryId, setUpgradeEntryId] = useState(newCampaignEntryId);
  const markCheckoutReturn = useCheckoutReturnRefresh('creative_studio', 'game_publish_unlisted_upgrade');
  const reportedGateRef = useRef<string | null>(null);

  const plan = readAccountPlan(account);
  const isFreePlan = signedIn && plan === 'free';
  const isPaidPlan = signedIn && Boolean(plan) && plan !== 'free';
  const isStopped = shareStatus?.active?.status === 'stopped';
  const liveUrl = isStopped
    ? undefined
    : shareStatus?.active?.status === 'published' && shareStatus.active.url
      ? shareStatus.active.url
      : session.linkUrl;
  const needsSignIn = Boolean(account && !signedIn && (session.linkToo || session.linkError?.authRequired));

  // Report gate impression once per distinct state.
  useEffect(() => {
    if (needsSignIn && reportedGateRef.current !== 'signin') {
      reportedGateRef.current = 'signin';
      reportEntitlementGateView('creative_studio', 'game_publish_panel_signin', {
        studio_id: 'game',
        publish_target: 'game',
      });
    } else if (isFreePlan && reportedGateRef.current !== 'unlisted') {
      reportedGateRef.current = 'unlisted';
      reportEntitlementGateView('creative_studio', 'game_publish_unlisted_upgrade', {
        studio_id: 'game',
        publish_target: 'game',
        entry_id: upgradeEntryId,
        ...(campaign ? { campaign_id: BLACK_FRIDAY_CAMPAIGN } : {}),
      });
    }
  }, [needsSignIn, isFreePlan, upgradeEntryId, campaign]);

  function handleUpgradeClick(event: MouseEvent<HTMLAnchorElement>) {
    const clickedId = upgradeEntryId;
    markCheckoutReturn(clickedId);
    // The upgrade link shows only to a signed-in Free account: open the console plans dialog directly.
    routeUpgradeClick(event, 'opengame_publish_unlisted', clickedId, {
      context: { studioId: 'game', modality: 'all' },
      signedIn,
      report: destination => reportEntitlementGateClick('creative_studio', 'open_pricing', 'game_publish_unlisted_upgrade', {
        studio_id: 'game',
        publish_target: 'game',
        entry_id: clickedId,
        destination,
        ...(campaign ? { campaign_id: BLACK_FRIDAY_CAMPAIGN } : {}),
      }),
    });
    window.setTimeout(() => setUpgradeEntryId(newCampaignEntryId()), 0);
  }

  const upgradeHref = campaignPricingUrl(locale, 'opengame_publish_unlisted', upgradeEntryId, { studioId: 'game', modality: 'all' });

  return (
    <div className="om-gp-od-block">
      {liveUrl ? (
        <div className="om-gp-od-line" data-done>
          <RemixIcon name="checkbox-circle-fill" size={14} />
          <span className="om-gp-od-line-text">{t('Live on OpenDesign')}</span>
          <CompactLink url={liveUrl} accountState={shareStatus?.accountState ?? account?.state} onNotify={onNotify} />
        </div>
      ) : (
        <div className="om-gp-od-line" data-failed={session.linkError ? true : undefined}>
          <label className="om-gp-od-line-text">
            <input
              type="checkbox"
              checked={session.linkToo}
              disabled={session.linkPublishing}
              onChange={event => gamePublishActions.setLinkToo(session.artifactId, event.target.checked)}
            />
            <span>
              {session.linkPublishing ? t('Publishing on OpenDesign…')
                : session.linkError ? (session.linkError.authRequired ? t('Sign in to OpenDesign to publish your play link.') : t('Publishing failed: {message}', { message: session.linkError.message }))
                  : t('Also publish on OpenDesign')}
            </span>
          </label>
          {!session.linkPublishing && !needsSignIn && (
            <Button
              variant="plain"
              type="button"
              className="om-gp-text-btn"
              onClick={() => {
                const accountState = shareStatus?.accountState ?? account?.state;
                if (isStopped) {
                  if (onOpenShare) onOpenShare();
                  else void gamePublishActions.publishLink(session.artifactId, 'resume', { accountState });
                  return;
                }
                void gamePublishActions.publishLink(session.artifactId, 'publish', { accountState });
              }}
            >
              {session.linkError ? t('Try again') : isStopped ? t('Resume existing link') : t('Only OpenDesign')}
            </Button>
          )}
        </div>
      )}

      {needsSignIn && !liveUrl && (
        <div className="om-gp-monetization-card" data-testid="game-publish-signin-hook">
          <div className="om-gp-monetization-copy">
            <strong>{t('Sign in to publish a live play link')}</strong>
            <span>{t('Get an instant OpenDesign play URL you can share for playtesting.')}</span>
          </div>
          <Button
            variant="plain"
            type="button"
            className="om-gp-primary om-gp-monetization-btn"
            disabled={signingIn || authorizing}
            onClick={() => void startPanelSignIn()}
          >
            <RemixIcon name={authorizing ? 'loader-4-line' : 'login-box-line'} size={14} className={authorizing ? 'animate-spin motion-reduce:animate-none' : undefined} />
            <span>{authorizing ? t('Waiting for sign-in…') : t('Sign in with OpenDesign')}</span>
          </Button>
        </div>
      )}

      {isFreePlan && (
        <div className="om-gp-monetization-card" data-tone="upgrade" data-testid="game-publish-unlisted-hook">
          <div className="om-gp-monetization-copy">
            <strong>
              <RemixIcon name="eye-off-line" size={13} />
              <span>{t('Unlisted link (private playtest)')}</span>
            </strong>
            <span>{t('Free links are shared in the community. Upgrade to Go+ to keep playtest links unlisted.')}</span>
          </div>
          <a
            className="om-gp-upgrade-link"
            href={upgradeHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleUpgradeClick}
            onAuxClick={event => { if (event.button === 1) handleUpgradeClick(event); }}
          >
            <RemixIcon name="sparkling-line" size={13} />
            <span>{campaign ? t('Upgrade · 50% OFF') : t('Upgrade to Go+')}</span>
            <RemixIcon name="external-link-line" size={12} />
          </a>
        </div>
      )}

      {isPaidPlan && (
        <div className="om-gp-unlisted-badge" data-testid="game-publish-unlisted-unlocked">
          <RemixIcon name="shield-check-line" size={13} />
          <span>{t('Unlisted playtest links unlocked on your plan')}</span>
        </div>
      )}
    </div>
  );
}
