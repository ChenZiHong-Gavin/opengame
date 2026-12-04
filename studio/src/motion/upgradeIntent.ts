import { planMediaEntitlement } from '../../../shared/account-plan';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import type { MonetizationModality } from '../../../shared/product-identity';
import { gatewayRequest } from './gatewayClient';
import { reportUpgradeResumeOpen, settingsEntryFrom } from './pageTracking';
import { refreshEntitlementAfterCheckout } from './entitlementAttribution';
import { UPGRADE_PLANS_OPENED_EVENT, type UpgradePlansOpenedDetail } from './trackingContext';
import { openPlansDialogWith } from './upgradeRouting';

/**
 * A short-lived "this visitor was about to upgrade" note that survives a sign-in started somewhere else.
 *
 * Plugin sign-in remembers which page to return to, not that the visitor was upgrading. Two paths lose that:
 * - an Agent asked for media while signed out and opened Model providers (`entry_from=agent_media_signed_out`); the
 *   visitor signs in there and comes back on Free or Go, but only a passive plan card is shown;
 * - an upgrade click started a sign-in that expired, was cancelled or failed; the visitor then signs in with
 *   Get started or Settings, and that plain sign-in opens nothing.
 *
 * The note is kept for 30 minutes in localStorage (a desktop sign-in finishes in the system browser and may come
 * back to a reloaded page) and is used once: when the account turns signed in on Free or Go, the console plans dialog
 * opens with the original attribution. Plus and above, or a newer upgrade click, drop it. Only the hook, entry id,
 * studio and modality are stored: no account, prompt or device data.
 */

export type UpgradeIntentReason = 'agent_media_sign_in' | 'upgrade_sign_in_retry';
export type UpgradeIntentAttribution = { hookId: EntitlementHookId; entryId: string; studioId?: string; modality?: MonetizationModality; gameId?: string };
type StoredIntent = { attribution: UpgradeIntentAttribution; reason: UpgradeIntentReason; savedAt: number };

const STORAGE_KEY = 'opengame.upgradeIntent.v1';
export const UPGRADE_INTENT_TTL_MS = 30 * 60_000;

let memory: StoredIntent | null = null;
// False when the last save could not be written: storage then cannot speak for this page's note.
let persisted = true;
let resuming: Promise<boolean> | null = null;
let retryAfter = false;

function read(): StoredIntent | null {
  let stored: StoredIntent | null;
  try {
    // Storage is the source of truth when readable: another tab may already have used or replaced the note.
    const raw = window.localStorage.getItem(STORAGE_KEY);
    stored = raw ? JSON.parse(raw) as StoredIntent : persisted ? null : memory;
  } catch {
    stored = memory; // storage blocked or unreadable: the in-memory copy still covers this page
  }
  if (!stored?.attribution?.hookId || !stored.attribution.entryId || typeof stored.savedAt !== 'number') return null;
  if (Date.now() - stored.savedAt > UPGRADE_INTENT_TTL_MS || stored.savedAt > Date.now() + 60_000) { clearUpgradeIntent(); return null; }
  return stored;
}

export function saveUpgradeIntent(attribution: UpgradeIntentAttribution, reason: UpgradeIntentReason) {
  memory = { attribution: { ...attribution }, reason, savedAt: Date.now() };
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memory)); persisted = true; } catch { persisted = false; /* in-memory only */ }
}

export function clearUpgradeIntent() {
  memory = null;
  persisted = true;
  try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* nothing stored */ }
}

export function peekUpgradeIntent(): Readonly<StoredIntent> | null { return read(); }

/**
 * Opens the plans dialog once for a saved intent when the account is signed in on Free or Go. Returns whether it
 * opened. Concurrent callers (the header and the sidebar both announce a sign-in) share one attempt.
 */
export function resumeUpgradeIntent(): Promise<boolean> {
  if (!read()) return Promise.resolve(false);
  // A sign-in announced while an attempt is still reading the account gets one more attempt afterwards.
  if (resuming) { retryAfter = true; return resuming; }
  resuming = (async () => {
    try {
      let summary = await gatewayRequest<AccountSummary>('settings/account');
      if (summary.state !== 'signed-in') return false;
      // Right after sign-in the first billing read may not have landed yet: read once with refresh before deciding.
      if (!summary.billingUnavailable && !summary.plan) summary = await gatewayRequest<AccountSummary>('settings/account?refresh=true').catch(() => summary);
      const intent = read();
      if (!intent) return false;
      if (summary.billingUnavailable) return false; // keep the note: the plan is unknown, a later sign-in event may know it
      const entitlement = planMediaEntitlement(summary.plan);
      if (entitlement === 'included') { clearUpgradeIntent(); return false; }
      if (entitlement !== 'not-included') return false; // plan not known yet: keep the note for a later read
      await openPlansDialogWith(intent.attribution);
      // Consumed only once the dialog opened; a newer note saved meanwhile stays.
      if (read()?.savedAt === intent.savedAt) clearUpgradeIntent();
      reportUpgradeResumeOpen(intent.attribution, intent.reason);
      // Same signal as an upgrade click that opened the dialog: the entry's checkout-return refresh is armed again.
      const detail: UpgradePlansOpenedDetail = { hookId: intent.attribution.hookId, entryId: intent.attribution.entryId, studioId: intent.attribution.studioId };
      window.dispatchEvent(new CustomEvent<UpgradePlansOpenedDetail>(UPGRADE_PLANS_OPENED_EVENT, { detail }));
      // Entries claim it in a microtask. No live entry owns this hook (e.g. agent_media_gate): refresh on return here.
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!detail.claimed) armReturnRefresh(intent.attribution, summary.plan);
      return true;
    } catch {
      return false;
    } finally {
      resuming = null;
    }
  })().then(opened => {
    if (opened || !retryAfter) { retryAfter = false; return opened; }
    retryAfter = false;
    return resumeUpgradeIntent();
  });
  return resuming;
}

let disarmReturn: (() => void) | null = null;
/** One checkout-return refresh for a plans dialog no entry on screen claimed: reads the plan, reports, updates providers. */
function armReturnRefresh(attribution: UpgradeIntentAttribution, planBefore?: string) {
  disarmReturn?.();
  const page = settingsEntryFrom() ? 'settings' as const : 'studio' as const;
  const onReturn = () => {
    if (document.visibilityState !== 'visible') return;
    disarmReturn?.();
    void refreshEntitlementAfterCheckout(page, attribution.hookId, attribution.entryId, Promise.resolve(planBefore?.trim().toLowerCase() || undefined), undefined, {
      ...(attribution.studioId ? { studioId: attribution.studioId } : {}),
      ...(attribution.modality ? { modality: attribution.modality } : {}),
    });
  };
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  disarmReturn = () => {
    window.removeEventListener('focus', onReturn);
    document.removeEventListener('visibilitychange', onReturn);
    disarmReturn = null;
  };
}

let installed = false;
const onAccountChanged = () => { void resumeUpgradeIntent(); };
/** Listens for sign-ins announced anywhere in Studio (header, Settings, Agent cards) and resumes a saved intent. */
export function installUpgradeIntentResume() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('motion:account-changed', onAccountChanged);
  // A desktop sign-in can finish while Studio reloads: check once on start too.
  void resumeUpgradeIntent();
}

/** Test-only: forget the saved intent and the listener. */
export function resetUpgradeIntent() {
  clearUpgradeIntent();
  resuming = null;
  retryAfter = false;
  disarmReturn?.();
  if (installed) window.removeEventListener('motion:account-changed', onAccountChanged);
  installed = false;
}
