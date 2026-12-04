import type { MouseEvent } from 'react';
import { campaignPlansAttribution, pricingLinkTargetProps, type CampaignEntrySource, type CampaignPricingContext } from './campaignAttribution';
import { gatewayRequest } from './gatewayClient';
import { UPGRADE_PLANS_OPENED_EVENT, getMotionSignedIn, setMotionSignedIn, type UpgradePlansOpenedDetail } from './trackingContext';
import { notifyProvidersChanged } from './useProviderDirectory';
import { clearUpgradeIntent, saveUpgradeIntent } from './upgradeIntent';
import { openExternalUrl } from '../utils/platformHost';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import type { MonetizationModality } from '../../../shared/product-identity';

/**
 * Where an upgrade click lands, reported as `destination` on the click. `sign_in` is a guest whose click started the
 * local sign-in; the console plans dialog opens by itself once that sign-in finishes.
 */
export type UpgradeDestination = 'amr_plans' | 'landing_pricing' | 'sign_in';

type PlansAttribution = { hookId: EntitlementHookId; entryId: string; studioId?: string; modality?: MonetizationModality; gameId?: string; templateId?: string };

const SIGN_IN_POLL_MS = 1500;
// Longer than the connector keeps a browser authorization open, so the account's own end state stops the wait.
const SIGN_IN_TIMEOUT_MS = 20 * 60_000;
// One pending "sign in, then plans" at a time: a newer upgrade click replaces the one still waiting.
let pendingSignIn = 0;
/** Test-only: forget a sign-in that is still waiting to open the plans dialog. */
export function resetPendingUpgradeSignIn() { pendingSignIn++; clearUpgradeIntent(); }

/** A signed-in account goes to the console plans dialog; a guest, or an account not known yet, signs in first. */
export function upgradeDestination(): UpgradeDestination {
  return getMotionSignedIn() === true ? 'amr_plans' : 'sign_in';
}

/**
 * Opens the console plans dialog for a signed-in account through the local service, the same way Settings › Upgrade
 * does: the system browser that holds the OpenDesign session, with a one-time account intent when available.
 * `hookId` becomes `od_entry_source`.
 */
export async function openPlansDialogWith(attribution: PlansAttribution) {
  const { url, opened } = await gatewayRequest<{ url: string; opened: boolean }>('settings/account/subscription', 'POST', attribution);
  if (opened) return;
  // Through the host (system browser in the desktop app, a new tab otherwise); never navigate the editor itself.
  await openExternalUrl(url);
}

/**
 * Opens the Pricing link a cancelled click would have opened. In a top-level browser tab that link navigates the tab
 * itself, which still works after the click's activation has expired (a late `window.open` would be blocked as a
 * popup); the desktop app and embedded frames open it through the host.
 */
async function openPricingFallback(pricingHref: string) {
  if (pricingLinkTargetProps().target) return openExternalUrl(pricingHref);
  window.location.assign(pricingHref);
}

function announceAccount() {
  notifyProvidersChanged();
  window.dispatchEvent(new Event('motion:account-changed'));
}

/** Waits for the browser sign-in this click started, then opens the plans dialog with the click's attribution. */
async function openPlansAfterSignIn(run: number, attribution: PlansAttribution, pricingHref: string) {
  const deadline = Date.now() + SIGN_IN_TIMEOUT_MS;
  let reopened = false;
  while (run === pendingSignIn && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, SIGN_IN_POLL_MS));
    if (run !== pendingSignIn) return;
    let summary: AccountSummary;
    try { summary = await gatewayRequest<AccountSummary>('settings/account'); } catch { continue; }
    if (run !== pendingSignIn) return;
    if (summary.state === 'signed-in') {
      pendingSignIn++;
      setMotionSignedIn(true);
      announceAccount();
      // The upgrade must land somewhere: Pricing when the dialog cannot open.
      await openPlansDialogWith(attribution).catch(() => openPricingFallback(pricingHref)).catch(() => {});
      // The return from the sign-in page already spent the entry's checkout-return refresh. Arm it again only now
      // that the page is open, so a return to Studio before then cannot spend it a second time.
      window.dispatchEvent(new CustomEvent<UpgradePlansOpenedDetail>(UPGRADE_PLANS_OPENED_EVENT, {
        detail: { hookId: attribution.hookId, entryId: attribution.entryId, studioId: attribution.studioId },
      }));
      return;
    }
    // Cancelled or failed: the header and Settings › Account show why. Nothing opens behind the visitor's back now,
    // but the upgrade is remembered: a sign-in the visitor finishes with Get started or Settings soon after still
    // lands on the plans dialog (upgradeIntent.ts).
    if (summary.state !== 'authorizing') { pendingSignIn++; saveUpgradeIntent(attribution, 'upgrade_sign_in_retry'); announceAccount(); return; }
    if (!reopened && summary.browserOpened === false && summary.authorizationUrl) {
      reopened = true;
      void openExternalUrl(summary.authorizationUrl).catch(() => {});
    }
  }
  // The wait ran out with the sign-in still open: remember the upgrade for a sign-in finished another way.
  if (run === pendingSignIn) saveUpgradeIntent(attribution, 'upgrade_sign_in_retry');
}

/**
 * An upgrade click from an account the app does not know to be signed in. Reads the account now (the app's own state
 * can lag a sign-in that just finished): signed in, it opens the plans dialog; otherwise it starts the local sign-in
 * with the click's attribution and opens the plans dialog once that sign-in finishes. Rejects when neither
 * could start, so the caller falls back to public Pricing.
 */
async function signInThenOpenPlans(run: number, attribution: PlansAttribution, pricingHref: string): Promise<UpgradeDestination> {
  let summary = await gatewayRequest<AccountSummary>('settings/account');
  if (summary.state !== 'signed-in') {
    if (run !== pendingSignIn) return 'sign_in';
    summary = await gatewayRequest<AccountSummary>('settings/account/login', 'POST', attribution);
    announceAccount();
  }
  // A newer click took over while this one was reading the account: it opens the dialog, with its own attribution,
  // and is the only one that reports a plans landing.
  if (run !== pendingSignIn) return 'sign_in';
  if (summary.state === 'signed-in') {
    setMotionSignedIn(true);
    // The page had not learned of this sign-in: let the header and the provider state catch up.
    announceAccount();
    await openPlansDialogWith(attribution);
    return 'amr_plans';
  }
  if (summary.state !== 'authorizing') throw new Error('OpenDesign sign-in did not start');
  void openPlansAfterSignIn(run, attribution, pricingHref);
  return 'sign_in';
}

/**
 * Click handler step for an upgrade link whose `href` is the Pricing page. It cancels the Pricing navigation and sends
 * the click to the console plans dialog, so nobody picks a plan on Pricing and has to sign in or subscribe again there.
 * Signed in, the dialog opens at once. A guest, or an account not known yet, signs in first (the browser sign-in the
 * header uses) and the dialog opens as soon as that finishes. Public Pricing stays the fallback whenever the local
 * service cannot do either. Call it after the link's `href` is final for this click. `report` receives where the click
 * actually landed, once the request settles: `amr_plans`, `sign_in` (sign-in started, plans follow), or
 * `landing_pricing` when it fell back to Pricing.
 */
export function routeUpgradeClick(
  event: MouseEvent<HTMLAnchorElement>,
  source: CampaignEntrySource,
  entryId: string,
  options: {
    context?: Pick<CampaignPricingContext, 'studioId' | 'modality' | 'gameId' | 'templateId'>;
    /** The entry's own sign-in state when it knows it (a card shown only to signed-in accounts); otherwise the app's. */
    signedIn?: boolean;
    report?: (destination: UpgradeDestination) => void;
  } = {},
): void {
  const report = options.report ?? (() => {});
  const pricingHref = event.currentTarget.href;
  event.preventDefault();
  const attribution = campaignPlansAttribution(source, entryId, options.context);
  // Every upgrade click takes over: a sign-in still waiting for an older click no longer opens anything, and an
  // upgrade remembered from an earlier failed sign-in gives way to this click's own landing.
  const run = ++pendingSignIn;
  clearUpgradeIntent();
  const signedIn = (options.signedIn ?? getMotionSignedIn()) === true;
  const landing: Promise<UpgradeDestination> = signedIn
    ? openPlansDialogWith(attribution).then(() => 'amr_plans' as const)
    : signInThenOpenPlans(run, attribution, pricingHref);
  // The click's own navigation was cancelled, so a failure opens the Pricing link through the host instead.
  void landing.then(report, () => {
    // A guest click a newer click replaced opens nothing: the newer one lands the upgrade.
    if (!signedIn && run !== pendingSignIn) { report('sign_in'); return; }
    report('landing_pricing');
    return openPricingFallback(pricingHref);
  });
}
