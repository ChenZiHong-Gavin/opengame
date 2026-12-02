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
import { ENABLED_PUBLISH_PLATFORMS, GAME_PUBLISH_PLATFORMS, sessionPublishPlatform, type GamePublishPlatformId } from './platforms';
import { PLAYABLE_NETWORKS, type PlayableNetworkId } from './playableNetworks';
import { ChoiceTiles } from '../../components/ui/ChoiceTiles';
import { PlatformIcon } from '../../../../packages/design-system/react/PlatformIcon';
import { CompactLink, WechatProgress } from './WechatProgress';
import { PlatformStepFlow } from './PlatformStepControls';
import { useOpenDesignPublishSignIn } from './useOpenDesignPublishSignIn';
import { reportGamePublishClick } from './gamePublishTracking';
import { GameShareStatsCard } from '../../components/GameShareStatsCard';
import { webPublishClient } from '../../components/webPublishClient';
import type { WebPublishStatusResponse } from '../../../../shared/web-publish';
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
  const { t } = useI18n();
  const { account, error: accountError } = useAccountSummary();
  const { startSignIn: startCardSignIn } = useOpenDesignPublishSignIn(artifactId, onNotify, 'game_publish_panel_signin', false);
  const session = useGamePublishSession(artifactId);
  const [localShareStatus, setLocalShareStatus] = useState<WebPublishStatusResponse | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);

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

  const enabled = GAME_PUBLISH_PLATFORMS.filter(item => ENABLED_PUBLISH_PLATFORMS.includes(item.id));
  const tiles = (
    <>
      {tileGroup(t('Game platforms'), enabled.map(item => ({ value: item.id, label: t(item.name), icon: tileIcon(item) })), value => choose(value as GamePublishPlatformId))}
      {tileGroup(t('Playable ad networks'), PLAYABLE_NETWORKS.map(network => ({ value: network.id, label: network.short ?? network.name, icon: tileIcon(network) })), value => choose('playable-ad', value as PlayableNetworkId))}
    </>
  );

  let body: ReactNode;
  let foot: ReactNode;
  let head: ReactNode;

  if (platform?.id === 'wechat' && session.view !== 'list') {
    // WeChat Mini Game runs end-to-end inside the right-hand publish panel (3-step stepper).
    head = header(platformTitle, { label: t('Platforms'), onClick: () => gamePublishActions.showList(artifactId) });
    body = <WechatProgress session={session} accountState={resolvedAccountState} onNotify={onNotify} />;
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
    body = <PlatformStepFlow session={session} accountState={resolvedAccountState} onNotify={onNotify} />;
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
