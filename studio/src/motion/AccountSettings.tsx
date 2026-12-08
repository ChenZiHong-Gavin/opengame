import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import * as tracking from './pageTracking';
import type { StudioDestination } from './creativeStudios';
import { destinationTarget, reportCreativeClick } from './exploreTracking';
import { Tooltip } from "../components/ui/Tooltip";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AccountSummary } from '../../../shared/provider-directory';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useSubscriptionOpener } from './useSubscriptionOpener';
import { gatewayRequest } from './gatewayClient';
import { GITHUB_REPOSITORY } from './githubRepository';
import { notifyProvidersChanged } from './useProviderDirectory';
import { createOfferVisit, reportOfferClick, useOfferImpression, type OfferVisit } from './offerTracking';
import { AccountOfferBadge } from './AccountOfferBadge';
import { MultimodalUpgradeButton } from './MultimodalOfferCard';
import { activeAccountOffer, MULTIMODAL_CAPABILITIES } from './accountOffer';
import { ModelAvatar, SettingsError, SettingsLoading } from './settingsPrimitives';
import offerStyles from './GenerationOffer.module.css';
import { clearActiveTemplateAttribution, consumePendingAttribution, evaluateEntitlementRefresh, readAccountPlan, resolveSettingsAttribution, type EntryAttribution } from './entitlementAttribution';
import { setMotionSignedIn } from './trackingContext';
import { copyTextToClipboard } from '../utils/clipboard';
import { saveUpgradeIntent } from './upgradeIntent';
import { formatBalance } from './balanceFormat';

type GuideArea = 'account' | 'provider_detail' | StudioDestination;
type ShowToast = ReturnType<typeof useToast>['showToast'];

/** Free and Go accounts are guided to Plus; other plans, unknown billing and signed-out accounts are not. */
export function upgradePlan(account: AccountSummary | null | undefined): 'free' | 'go' | undefined {
  const plan = account?.state === 'signed-in' && !account.billingUnavailable ? account.plan?.trim().toLowerCase() : undefined;
  return plan === 'free' || plan === 'go' ? plan : undefined;
}

function GuideCapabilities() {
  const { t } = useI18n();
  return <ul className="om-account-capabilities" aria-label={t('Multimodal')}>{MULTIMODAL_CAPABILITIES.map(item => <li key={item.label}><RemixIcon name={item.icon} size={16} />{t(item.label)}</li>)}</ul>;
}

function GuideOffer({ callout = false }: { callout?: boolean }) {
  const { t } = useI18n(), offer = activeAccountOffer();
  return offer && <AccountOfferBadge appearance={callout ? 'callout' : 'inline'} label={t(offer.title)} detail={offer.detail && t(offer.detail)} />;
}

/** Sign-in benefits shown in the OpenDesign provider settings. */
export function SignInGuide({ action }: { action: ReactNode }) {
  const { t } = useI18n();
  useEffect(() => { tracking.reportEntitlementGateView('settings', 'settings_signin'); }, []);
  return <section className="om-card om-plan-guide" data-guide="sign-in">
    <div className="om-plan-guide-head"><h2 className="om-title">{t('Sign in to start multimodal generation')}</h2><span className="om-badge">{t('Plus and above')}</span></div>
    <p className="om-muted" data-quiet>{t('Sign in, then upgrade to Plus to generate 3D assets, game art, SFX, voiceovers, and video right in OpenGame. No API keys to set up.')}</p>
    <GuideCapabilities />
    <div className="om-settings-actions">{action}<GuideOffer callout /></div>
  </section>;
}

type UpgradeGuideProps = { plan: 'free' | 'go'; subscription: ReturnType<typeof useSubscriptionOpener> };

const subscriptionImageModels = [
  { id: 'gpt-image-2', name: 'GPT Image 2.0' },
  { id: 'nano-banana-2', name: 'Nano Banana 2' },
  { id: 'seedream-5.0', name: 'Seedream 5.0' },
  { id: 'seedream-5.5', name: 'Seedream 5.5' },
] as const;

function SubscriptionGuide({ kind, visit, children }: { kind: 'sign-in' | 'upgrade'; visit: OfferVisit; children: ReactNode }) {
  const { t } = useI18n();
  const headingId = useId();
  const signedOut = kind === 'sign-in';
  const offerKind = signedOut ? 'sign_in' : 'upgrade';
  const card = useOfferImpression(visit, offerKind);
  const title = signedOut ? t('Sign in for {offer} on select models') : t('{offer} on select models');
  const [before, after] = title.split('{offer}');
  return <section ref={card} data-generation-offer={offerKind} className={offerStyles.subscriptionCard} data-guide={kind} aria-labelledby={headingId}>
    <div className={offerStyles.subscriptionHeading}>
      <h2 id={headingId}>{before}<span className={offerStyles.unlimitedText}>{t('7 days of unlimited use')}</span>{after}</h2>
      <span className={offerStyles.dealTag}>
        {t('Annual Pro & Max')}
      </span>
    </div>
    <div className={offerStyles.benefits}>
      <p className={offerStyles.modelSummary}>
        {subscriptionImageModels.map(({ id, name }, index) => (
          <span className={offerStyles.modelItem} key={id}>
            <ModelAvatar modelId={id} name={name} />{name}
            {index < subscriptionImageModels.length - 1 && <span className={offerStyles.modelSeparator} aria-hidden="true">｜</span>}
          </span>
        ))}
      </p>
      {kind === 'upgrade' && <ul className={offerStyles.dealTags} aria-label={t('Subscription offers')}>
        <li className={offerStyles.dealTag}>{t('Go Max annual from')} <strong>{t('$100/mo')}</strong></li>
        <li className={offerStyles.dealTag}>Claude / GPT <strong>{t('up to 20% off')}</strong></li>
      </ul>}
    </div>
    <div className={`om-settings-actions ${offerStyles.upgradeAction}`}>
      {children}
    </div>
  </section>;
}

/** Free / Go guide shared by the account page and the OpenDesign provider: what upgrading to Plus unlocks. */
export function UpgradeGuide({ plan, subscription }: UpgradeGuideProps) {
  const { t } = useI18n();
  useEffect(() => { tracking.reportEntitlementGateView('settings', 'settings_subscription'); }, []);
  return <section className="om-card om-plan-guide" data-guide="upgrade">
    <div className="om-plan-guide-head"><h2 className="om-title om-plan-name">{plan === 'free' ? t('Free plan') : 'Go'}</h2><span className="om-badge">{t('Current plan')}</span></div>
    <p className="om-muted">{t('Upgrade to Plus to generate 3D assets, game art, SFX, music, and video. Pro and Max include them too.')}</p>
    <GuideCapabilities />
    <GuideOffer />
    <div className="om-settings-actions">{subscription.button('view_plans', true)}{subscription.button('manage_subscription')}{subscription.link}</div>
  </section>;
}

let pendingAccountSummary: Promise<AccountSummary> | null = null;
let lastSignedInIdentity: string | null = null;

function syncAccountAttributionBoundary(value: AccountSummary) {
  const next = value.state === 'signed-in'
    ? (value.user?.email?.trim().toLowerCase() || value.user?.name?.trim() || '__signed_in__')
    : null;
  if (lastSignedInIdentity !== null && next !== lastSignedInIdentity) {
    clearActiveTemplateAttribution();
  }
  lastSignedInIdentity = next;
}

/** Coalesces simultaneous cold-start `settings/account` reads without caching settled responses. */
export function fetchAccountSummary(options?: { billing?: boolean; coalesce?: boolean }): Promise<AccountSummary> {
  if (options?.billing) {
    pendingAccountSummary = null;
    return gatewayRequest<AccountSummary>('settings/account?refresh=true');
  }
  if (!options?.coalesce) {
    pendingAccountSummary = null;
    return gatewayRequest<AccountSummary>('settings/account');
  }
  if (!pendingAccountSummary) {
    const request = gatewayRequest<AccountSummary>('settings/account').finally(() => {
      if (pendingAccountSummary === request) pendingAccountSummary = null;
    });
    pendingAccountSummary = request;
  }
  return pendingAccountSummary;
}

export function useAccountSummary(options?: { eager?: boolean }) {
  const eager = options?.eager ?? true;
  const [account, updateAccount] = useState<AccountSummary | null>(null), [error, setError] = useState(false);
  const request = useRef(0);
  const setAccount = useCallback((value: AccountSummary) => { request.current++; syncAccountAttributionBoundary(value); setMotionSignedIn(value.state === 'signed-in'); updateAccount(value); setError(false); }, []);
  const refresh = useCallback(async (billing = false, coalesce = false) => {
    const current = ++request.current;
    try {
      const value = await fetchAccountSummary({ billing, coalesce });
      if (current !== request.current) return;
      syncAccountAttributionBoundary(value);
      setMotionSignedIn(value.state === 'signed-in');
      updateAccount(value); setError(false);
      return value;
    } catch { if (current === request.current) setError(true); }
  }, []);
  useEffect(() => { if (eager) void refresh(false, true); const update = () => void refresh(); window.addEventListener('motion:account-changed', update); return () => { request.current++; window.removeEventListener('motion:account-changed', update); }; }, [eager, refresh]);
  useEffect(() => {
    if (account?.state !== 'authorizing') return;
    let reading = false;
    const readStatus = async () => {
      if (reading) return;
      reading = true;
      try { await refresh(); } finally { reading = false; }
    };
    const onReturn = () => {
      if (document.visibilityState === 'visible') void readStatus();
    };
    const timer = setInterval(readStatus, 1500);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [account?.state, refresh]);
  return { account, error, refresh, setAccount };
}
type AccountAction = 'login' | 'logout' | 'cancel';
/**
 * Sign-in state and actions shared by the account page and the OpenDesign provider, so either can sign in in place.
 * A finished sign-in reloads the provider directory and announces itself; plan details load with a billing refresh.
 */
export function useAccountSignIn(area: GuideArea, showToast: ShowToast, provider?: { id: string; custom?: boolean; protocol?: string }) {
  const { t } = useI18n(), state = useAccountSummary(), [busy, setBusy] = useState(false), previous = useRef<string | undefined>(undefined);
  const lastSignInAttributionRef = useRef<EntryAttribution | undefined>(undefined);
  const { account, refresh } = state;
  const accountState = account?.state;
  const inGenerator = typeof area !== 'string';
  const refreshBilling = useCallback(async (checkout?: EntryAttribution) => {
    const prevPlan = readAccountPlan(account);
    const updated = await refresh(true);
    const { billingOk, planChanged } = evaluateEntitlementRefresh(prevPlan, updated);
    const stateOrBillingChanged = Boolean(updated && (updated.state !== account?.state || updated.plan?.trim().toLowerCase() !== account?.plan?.trim().toLowerCase()
      || Boolean(updated.billingUnavailable) !== Boolean(account?.billingUnavailable)));
    if (stateOrBillingChanged) notifyProvidersChanged();
    // The header balance reads its own copy of the account; announce a new balance so it follows.
    if (updated && updated.balance !== account?.balance) window.dispatchEvent(new Event('motion:account-changed'));
    if (checkout) {
      tracking.reportEntitlementRefresh(
        inGenerator ? 'creative_studio' : 'settings',
        checkout.hookId,
        checkout.entryId,
        billingOk ? 'success' : 'failure',
        planChanged,
        {
          ...(checkout.studioId ? { studio_id: checkout.studioId } : {}),
          ...(checkout.modality ? { modality: checkout.modality } : {}),
          ...(checkout.entryFrom ? { entry_from: checkout.entryFrom } : {}),
        },
      );
    }
  }, [account, refresh, inGenerator]);
  const trackAction = (element: Parameters<typeof tracking.reportSettingsClick>[1], includeProvider = false, attribution?: EntryAttribution) => {
    if (inGenerator) reportCreativeClick('creative_studio', 'asset_create', element, destinationTarget(area), attribution);
    else tracking.reportSettingsClick(area, element, {
      ...(includeProvider && provider ? { provider } : {}),
      ...(attribution ? {
        hook_id: attribution.hookId,
        entry_id: attribution.entryId,
        ...(attribution.studioId ? { studio_id: attribution.studioId } : {}),
        ...(attribution.modality ? { modality: attribution.modality } : {}),
        ...(attribution.gameId ? { game_id: attribution.gameId } : {}),
        ...(attribution.templateId ? { template_id: attribution.templateId } : {}),
      } : {}),
    });
  };
  const subscription = useSubscriptionOpener((element, attribution) => trackAction(element, false, attribution), message => showToast(message, 'error'), refreshBilling);
  // Order matters: the event below triggers a plain refresh, so the billing refresh must be issued after it to win.
  useEffect(() => {
    if (previous.current === 'authorizing' && accountState === 'signed-in') {
      if (!inGenerator) notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed')); showToast(t('Signed in to OpenDesign'), 'info');
    }
    previous.current = accountState;
  }, [accountState, inGenerator, t, showToast]);
  useEffect(() => {
    if (accountState !== 'signed-in') return;
    const billing = refresh(true);
    // The composer replaces its sign-in card when the catalog reloads. Resolve the plan first.
    if (inGenerator) void billing.then(notifyProvidersChanged);
  }, [accountState, inGenerator, refresh]);
  async function action(name: AccountAction, cardAttribution?: EntryAttribution) {
    const fallbackSignInHook = accountState === 'reauth-required'
      ? 'session_expired_401'
      : inGenerator
        ? 'studio_generate'
        : 'settings_signin';
    const attribution = name === 'login'
      ? resolveSettingsAttribution(cardAttribution ?? consumePendingAttribution('sign_in', fallbackSignInHook))
      : undefined;
    if (name === 'login') lastSignInAttributionRef.current = attribution;
    // Model providers opened by an Agent media request while signed out: the visitor signs in to generate media, which
    // Free and Go cannot do, so a Free/Go sign-in continues to the plans dialog (upgradeIntent.ts).
    if (name === 'login' && attribution?.entryFrom === 'agent_media_signed_out') {
      saveUpgradeIntent({ hookId: 'agent_media_gate', entryId: attribution.entryId,
        ...(attribution.studioId ? { studioId: attribution.studioId } : {}),
        ...(attribution.modality ? { modality: attribution.modality } : {}),
        ...(attribution.gameId ? { gameId: attribution.gameId } : {}) }, 'agent_media_sign_in');
    }
    if (!cardAttribution) trackAction(name === 'login' ? 'sign_in' : name === 'logout' ? 'sign_out' : 'cancel_sign_in', true, attribution);
    setBusy(true);
    try {
      const payload = attribution ? {
        hookId: attribution.hookId,
        entryId: attribution.entryId,
        ...(attribution.studioId ? { studioId: attribution.studioId } : {}),
        ...(attribution.modality ? { modality: attribution.modality } : {}),
        ...(attribution.entryFrom ? { entryFrom: attribution.entryFrom } : {}),
        ...(attribution.gameId ? { gameId: attribution.gameId } : {}),
        ...(attribution.templateId ? { templateId: attribution.templateId } : {}),
      } : {};
      const nextAccount = await gatewayRequest<AccountSummary>('settings/account/' + name, 'POST', payload);
      if (name === 'logout') clearActiveTemplateAttribution();
      state.setAccount(nextAccount);
      if (!inGenerator) notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed'));
    }
    catch (error) { showToast(error instanceof Error ? error.message : t('Could not update account'), 'error'); }
    finally { setBusy(false); }
  }
  const trackBrowserSignIn = () => trackAction('open_browser_signin', false, lastSignInAttributionRef.current);
  return { state, busy, action, subscription, refreshBilling, trackBrowserSignIn };
}

/** Signed out: the multimodal sign-in guide. Otherwise the sign-in status card: browser authorization, expiry, failure, connected. */
export function AccountStatus({ account, busy, action, showToast, renderSignIn, onOpenBrowserSignIn }: {
  account: AccountSummary; busy: boolean; action: (name: AccountAction) => void | Promise<void>; showToast: ShowToast;
  renderSignIn?: () => ReactNode; onOpenBrowserSignIn?: () => void;
}) {
  const { t } = useI18n();
  const [linkCopied, setLinkCopied] = useState(false);
  const copyTimerRef = useRef<number | undefined>(undefined);
  const signedIn = account.state === 'signed-in', pending = account.state === 'authorizing', expired = account.state === 'reauth-required';
  const syncing = pending && account.syncing, failure = !pending && !signedIn ? account.errorCode : undefined;
  const authUrl = pending && !syncing ? account.authorizationUrl : undefined;
  useEffect(() => {
    setLinkCopied(false);
    if (copyTimerRef.current !== undefined) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = undefined;
    }
  }, [authUrl]);
  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
  }, []);
  const retry = failure === 'setup_failed' || failure === 'connector_unavailable';
  const signInIcon = expired || failure
    ? <RemixIcon name={retry ? 'refresh-line' : 'login-box-line'} size={17} />
    : <span className="om-opendesign-mark" aria-hidden="true" />;
  const signIn = <Button variant="ghost" className="om-button h-auto" data-primary disabled={busy} onClick={() => void action('login')}>{signInIcon}{t(retry ? 'Retry' : expired || failure ? 'Sign in again' : 'Sign in with OpenDesign')}</Button>;
  // When the service cannot install the sign-in component itself, this command installs it where the service looks,
  // independent of the terminal's PATH; Retry then finds it without a restart.
  const command = failure === 'connector_unavailable' ? account.connectorInstall?.command : undefined;
  async function copyCommand() {
    try { await navigator.clipboard.writeText(command!); showToast(t('Command copied'), 'info'); }
    catch { showToast(t('Copy failed. Check clipboard permissions and try again.'), 'error'); }
  }
  async function copyAuthorizationUrl() {
    if (!authUrl) return;
    const copied = await copyTextToClipboard(authUrl);
    if (copied) {
      setLinkCopied(true);
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setLinkCopied(false);
        copyTimerRef.current = undefined;
      }, 2500);
      showToast(t('Sign-in link copied'), 'info');
      return;
    }
    setLinkCopied(false);
    showToast(t('Could not copy. Select and copy the text manually.'), 'error');
  }
  // The connector opens the activation page itself; the link is the fallback, and leads only when opening failed.
  const browserLink = authUrl && <a className="om-button" data-primary={account.browserOpened === false || undefined} href={authUrl} target="_blank" rel="noreferrer" onClick={() => (onOpenBrowserSignIn ? onOpenBrowserSignIn() : tracking.reportSettingsClick('account', 'open_browser_signin'))}>{t('Continue in browser')}<RemixIcon name="external-link-line" size={15} /></a>;
  const copyAuthLinkButton = authUrl && <Button variant="ghost" className="om-button h-auto" onClick={() => void copyAuthorizationUrl()}><RemixIcon name={linkCopied ? 'check-line' : 'file-copy-line'} size={15} />{t(linkCopied ? 'Sign-in link copied' : 'Copy sign-in link')}</Button>;
  if (!signedIn && !pending && !expired && !failure) return renderSignIn ? renderSignIn() : <SignInGuide action={signIn} />;
  return <section className="om-card om-account-summary"><div><h2 className="om-subtitle">{t(signedIn ? 'Connected to OpenDesign' : syncing ? 'Finishing sign-in' : pending ? 'Complete sign-in in your browser' : expired ? 'OpenDesign sign-in expired' : 'Sign in to OpenDesign')}</h2><p className="om-muted">{t(signedIn ? 'Account models and your own providers can be selected side by side.' : expired ? 'Sign in again to keep using your account models, subscription and usage.' : 'Sign in with OpenDesign to sync your models, subscription and usage.')}</p>
    {pending && <p className="om-muted" role="status">{t(syncing ? 'Authorized. Syncing your account…' : account.authorizationUrl ? 'Waiting for browser authorization…' : 'Connecting to OpenDesign. Please wait…')}{account.userCode && !syncing && <strong className="om-account-code">{account.userCode}</strong>}</p>}
    {authUrl && <><p className="om-muted">{t('Or copy this link to open it in another browser:')}</p><pre className="om-code-block" data-account-auth-url>{authUrl}</pre></>}
    {account.error && <p className="om-muted" role="alert">{t(account.error)}</p>}
    {command && <pre className="om-code-block">{command}</pre>}</div>
    <div className="om-settings-actions">{signedIn ? <Button variant="ghost" className="om-button h-auto" onClick={() => void action('logout')} disabled={busy}>{t('Sign out')}</Button> : pending ? <>{browserLink}{copyAuthLinkButton}<Button variant="ghost" className="om-button h-auto" disabled={busy || syncing} onClick={() => void action('cancel')}>{t('Cancel')}</Button></> : expired ? <>{signIn}<Button variant="ghost" className="om-button h-auto" onClick={() => void action('logout')} disabled={busy}>{t('Sign out')}</Button></> : <>{signIn}{command && <Button variant="ghost" className="om-button h-auto" onClick={() => void copyCommand()}>{t('Copy command')}</Button>}{failure === 'credentials_rejected' && <a className="om-button" href={`${GITHUB_REPOSITORY}/issues/new/choose`} target="_blank" rel="noreferrer">{t('Report an issue')}<RemixIcon name="external-link-line" size={15} /></a>}</>}</div>
  </section>;
}

export function AccountSettings({ subscription = false, openProviders }: { subscription?: boolean; openProviders: () => void }) {
  const { t } = useI18n(), toast = useToast(), { state, busy, action, subscription: subscriptionOpener, refreshBilling, trackBrowserSignIn } = useAccountSignIn('account', toast.showToast);
  const visit = useMemo(() => createOfferVisit({ settingsSection: subscription ? 'subscription' : 'account' }), [subscription]);
  const [refreshing, setRefreshing] = useState(false);
  const signedIn = state.account?.state === 'signed-in';
  async function refreshUsage() {
    tracking.reportSettingsClick('account', 'refresh_billing');
    setRefreshing(true);
    try { await refreshBilling(); } finally { setRefreshing(false); }
  }
  const account = state.account;
  const plan = upgradePlan(account);
  const name = account?.user?.name?.trim(), email = account?.user?.email, named = Boolean(name) && name!.toLowerCase() !== email?.toLowerCase();
  const showGuestAvatar = !signedIn;
  return <div className="om-settings-page">
    {state.error ? <SettingsError retry={() => void state.refresh(true)} /> : !account ? <SettingsLoading /> : <>
      <div className="om-account-identity">
        <span className={showGuestAvatar ? 'om-avatar om-account-guest-avatar' : 'om-avatar'}><RemixIcon name="user-3-line" size={showGuestAvatar ? 26 : 36} /></span>
        <h1 className="om-title">{subscription ? t('Subscription & usage') : named ? name : email || t('Your OpenDesign account')}</h1>
        <p className="om-muted">{(subscription || named) && email ? email : t('Your creative workspace, connected.')}</p>
      </div>
      {plan && <SubscriptionGuide kind="upgrade" visit={visit}>
        <MultimodalUpgradeButton visit={visit} subscription={subscriptionOpener} label={t('Upgrade to Plus', undefined, 'subscription offer')} />
      </SubscriptionGuide>}
      {(!subscription || !signedIn) && <AccountStatus account={account} busy={busy} action={action} showToast={toast.showToast} onOpenBrowserSignIn={trackBrowserSignIn}
        renderSignIn={() => <SubscriptionGuide kind="sign-in" visit={visit}>
          <Button variant="plain" title={t('Sign in with OpenDesign')} disabled={busy} onClick={() => void action('login', reportOfferClick(visit, 'sign_in'))}>
            {t('Sign in now')}<RemixIcon name="arrow-right-up-line" size={12} />
          </Button>
        </SubscriptionGuide>} />}
      {subscription ? <>
        <section className="om-settings-section"><div className="om-settings-row"><h2 className="om-subtitle">{t('Subscription & usage')}</h2>{signedIn && <Tooltip label={t('Refresh account')} wrap><IconButton variant="ghost" className="motion-icon-button" aria-label={t('Refresh account')} disabled={refreshing} aria-busy={refreshing} onClick={() => void refreshUsage()} icon={<RemixIcon name={refreshing ? 'loader-4-line' : 'refresh-line'} size={17} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />} /></Tooltip>}</div>
          {!(signedIn && account.billingUnavailable) && <div className="om-account-metrics"><div className="om-card"><span className="om-muted">{t('Current plan')}</span><h3 className="om-title">{signedIn && account.plan ? account.plan === 'free' ? t('Free plan') : account.plan : '—'}</h3><p className="om-muted">{t(signedIn ? 'Managed by OpenDesign' : 'Sign in to view your plan')}</p></div><div className="om-card"><span className="om-muted">{t('Available balance')}</span><h3 className="om-title">{signedIn && account.balance != null ? formatBalance(account.balance) : '—'}</h3><p className="om-muted">{t(signedIn ? 'Account credits in USD' : 'Sign in to view usage')}</p></div></div>}
          {signedIn && account.billingUnavailable && <div className="om-settings-row"><p className="om-muted">{t(account.billingError?.status === 403 ? "The billing service declined this request. Open Manage subscription to check your plan in OpenDesign." : "Couldn't load your plan and balance. Account models are unaffected and can be used as usual.")}</p><Button variant="ghost" className="om-button h-auto" disabled={refreshing} aria-busy={refreshing} onClick={() => void refreshUsage()}><RemixIcon name={refreshing ? 'loader-4-line' : 'refresh-line'} size={15} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />{t('Refresh')}</Button></div>}
          {signedIn && plan !== 'free' && <>{subscriptionOpener.button('manage_subscription')}{!plan && subscriptionOpener.link}</>}
        </section>
      </> : <section className="om-card om-settings-row">
        <div className="om-account-models-copy">
          <h2 className="om-subtitle">{t('Your models, your choice')}</h2>
          <p className="om-muted" data-quiet>{t('Use account models or connect your own API keys. Choose a default for each capability.')}</p>
        </div>
        <Button variant="ghost" className="om-button h-auto" onClick={openProviders}>{t('Model providers')}<RemixIcon name="arrow-right-line" size={15} /></Button>
      </section>}
    </>}
    <StudioToastViewport {...toast} />
  </div>;
}
