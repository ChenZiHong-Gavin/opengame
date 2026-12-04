import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import type { AccountSummary } from '../../../shared/provider-directory';
import { useI18n } from '../i18n/I18n';
import { gatewayRequest } from './gatewayClient';
import { notifyProvidersChanged } from './useProviderDirectory';
import type { CreativePage } from './exploreTracking';
import { newTrackingId } from './reporting';
import { trackMotion } from './tracking';
import styles from './StartEntry.module.css';

/**
 * Top-right / sidebar call to action for visitors who are not signed in: it takes the avatar's place. One click starts
 * the OpenDesign browser sign-in (the same handoff as Settings > Account) and the visitor stays on the current page;
 * the control follows the sign-in and turns into the avatar once it completes. Only when sign-in cannot start does it
 * open Settings > Account, where the reason is shown. While waiting, a portaled collision-aware popover says to approve
 * on the opened page and offers to reopen it or cancel, without breaking sidebar sizing or clipping in overflow containers.
 * The header and the collapsed sidebar can both hold this entry; only the one on screen shows the popover.
 * The popover belongs to a sign-in the visitor started (or reopened) from this entry in this page. A sign-in already
 * waiting when the page opens, or one started elsewhere (launch screen, agent card, publish, upgrade), keeps only the
 * Continue in browser label: those surfaces show their own guidance, and a visitor who just arrived clicked nothing.
 */

// The sign-in whose waiting popover was already counted, so a rebuilt header does not count it again.
let countedEntryId: string | undefined;
// The sign-in this entry started or reopened in this page; module-level so a rebuilt header or sidebar keeps it.
let ownedEntryId: string | undefined;
/** Test-only: forget which sign-in this page started and counted. */
export function resetStartEntrySession() { countedEntryId = undefined; ownedEntryId = undefined; }

export function StartEntry({ account, trackingPage, openAccount }: { account: AccountSummary; trackingPage: CreativePage; openAccount: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Unknown until the observer reports, so a clipped entry never flashes or counts its popover on mount.
  const [onScreen, setOnScreen] = useState(() => typeof IntersectionObserver === 'undefined');
  const authorizing = account.state === 'authorizing';
  const syncing = authorizing && account.syncing;
  const activationUrl = authorizing && !syncing ? account.authorizationUrl : undefined;
  const [, setOwned] = useState(ownedEntryId);
  const own = (id: string | undefined) => { ownedEntryId = id; setOwned(id); };
  const ownsSignIn = Boolean(account.signInEntryId) && account.signInEntryId === ownedEntryId;
  const showWaitingHint = onScreen && authorizing && !syncing && ownsSignIn && Boolean(activationUrl || account.browserOpened === false);

  // A collapsed sidebar keeps its entry mounted but clipped to nothing; its popover would float on its own.
  useEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setOnScreen(Boolean(entry && entry.intersectionRatio >= 0.5)), { threshold: [0, 0.5, 1] });
    observer.observe(trigger);
    return () => observer.disconnect();
  }, []);

  const entryId = account.signInEntryId;
  useEffect(() => {
    if (!showWaitingHint || !entryId || entryId === countedEntryId) return;
    countedEntryId = entryId;
    void trackMotion('surface_view', { page_name: trackingPage, area: 'account', element: 'guide', offer_kind: 'sign_in', hook_id: 'header_signin', entry_id: entryId });
  }, [showWaitingHint, entryId, trackingPage]);

  function trackBrowserReopen(interactionMethod: 'keyboard' | 'pointer') {
    void trackMotion('ui_click', {
      page_name: trackingPage,
      area: 'header',
      element: 'open_browser_signin',
      hook_id: 'header_signin',
      ...(account.signInEntryId ? { entry_id: account.signInEntryId } : {}),
      interaction_method: interactionMethod,
    });
  }

  async function cancelSignIn() {
    setCancelling(true);
    try {
      await gatewayRequest('settings/account/cancel', 'POST');
      notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed'));
    } catch {
      openAccount();
    } finally {
      setCancelling(false);
    }
  }

  async function start(event: MouseEvent) {
    const interactionMethod = event.detail === 0 ? 'keyboard' : 'pointer';
    if (authorizing) {
      if (activationUrl) {
        own(account.signInEntryId);
        trackBrowserReopen(interactionMethod);
        window.open(activationUrl, '_blank', 'noopener,noreferrer');
      } else {
        void trackMotion('ui_click', {
          page_name: trackingPage,
          area: 'header',
          element: 'start_sign_in',
          hook_id: 'header_signin',
          interaction_method: interactionMethod,
        });
        openAccount();
      }
      return;
    }
    const entryId = newTrackingId();
    void trackMotion('ui_click', {
      page_name: trackingPage,
      area: 'header',
      element: 'start_sign_in',
      hook_id: 'header_signin',
      entry_id: entryId,
      interaction_method: interactionMethod,
    });
    own(entryId);
    setBusy(true);
    try {
      const started = await gatewayRequest<AccountSummary>('settings/account/login', 'POST', {
        hookId: 'header_signin',
        entryId,
      });
      notifyProvidersChanged();
      // A sign-in already running elsewhere answers with its own entry id: the visitor asked for it here, so guide it here.
      if (started?.state === 'authorizing' && started.signInEntryId) own(started.signInEntryId);
      window.dispatchEvent(new Event('motion:account-changed'));
      // A sign-in that fails as it starts still answers normally: show its reason and recovery.
      if (started?.errorCode && started.state !== 'authorizing' && started.state !== 'signed-in') openAccount();
    } catch {
      // Settings > Account reads the account again and shows why sign-in could not start.
      openAccount();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Popover.Root modal={false} open={showWaitingHint}>
        <Popover.Trigger
          render={
            <Button ref={triggerRef} variant="plain" type="button" className={styles.start} disabled={busy || syncing} onClick={event => void start(event)}>
              <RemixIcon className={styles.icon} name="sparkling-fill" size={14} />
              <span>{t(syncing ? 'Finishing sign-in' : activationUrl ? 'Continue in browser' : authorizing ? 'Signing in…' : 'Get started')}</span>
            </Button>
          }
        />
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={12} className={styles.positioner}>
            <Popover.Popup initialFocus={false} className={styles.popover} role="status" data-testid="start-entry-waiting-hint">
              <p className={styles.popoverTitle}>{t('Approve sign-in in your browser')}</p>
              <p className={styles.popoverText} data-warning={account.browserOpened === false || undefined}>
                {t(account.browserOpened === false ? "Your browser didn't open — use Continue in browser." : 'Click Approve on the page that opened, then come back here.')}
              </p>
              <div className={styles.popoverActions}>
                {activationUrl && (
                  <a
                    className={styles.popoverPrimary}
                    href={activationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={event => trackBrowserReopen(event.detail === 0 ? 'keyboard' : 'pointer')}
                  >
                    <span>{t('Continue in browser')}</span>
                    <RemixIcon name="external-link-line" size={13} />
                  </a>
                )}
                <Button variant="plain" type="button" className={styles.popoverSecondary} disabled={cancelling} onClick={() => void cancelSignIn()}>
                  {t('Cancel')}
                </Button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
