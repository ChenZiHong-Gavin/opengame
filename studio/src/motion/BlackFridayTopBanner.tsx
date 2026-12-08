import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import flameArtUrl from './bf-dusk-flame.jpg';
import styles from './BlackFridayTopBanner.module.css';
import { BLACK_FRIDAY_CAMPAIGN, COUNTDOWN_CYCLE_SECONDS, blackFridayActive, campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps, readBlackFridayCountdown } from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import type { CreativePage } from './exploreTracking';
import { trackMotion } from './tracking';
import { routeUpgradeClick } from './upgradeRouting';

export { COUNTDOWN_CYCLE_SECONDS, readBlackFridayCountdown };

/** The "New: Happywan" line joins the banner copy from 2026-12-08 00:10 Beijing time, after the model launches. */
export const HAPPYWAN_BANNER_STARTS_AT = Date.parse('2026-12-08T00:10:00+08:00');
const HAPPYWAN_MODEL_NAME = 'Happywan';
export const happywanBannerActive = (now = Date.now()) => now >= HAPPYWAN_BANNER_STARTS_AT;

// One impression per page load: the banner remounts when the workspace frame does, which is not a new view.
let impressionReported = false;
/** Stage-level CSS variable carrying the visible campaign banner's height (unset when no banner is shown). */
export const CAMPAIGN_BANNER_HEIGHT_VAR = '--om-campaign-banner-height';

/** Test hook: start a fresh page load. */
export function resetBlackFridayImpression() { impressionReported = false; }

/** `onClose` is the visitor's dismissal; `onExpire` hides the banner when the campaign window ends while the page is open. */
export function BlackFridayTopBanner({ onClose, onExpire, trackingPage }: { onClose: () => void; onExpire?: () => void; trackingPage: CreativePage }) {
  const { locale, t } = useI18n();
  const [time, setTime] = useState(() => readBlackFridayCountdown());
  const bannerRef = useRef<HTMLElement>(null);

  // Publish the banner's rendered height on its stage so first-screen layouts below it (the Explore hero)
  // can subtract it instead of overflowing the viewport. Removed again when the banner unmounts.
  useEffect(() => {
    const banner = bannerRef.current;
    const stage = banner?.parentElement;
    if (!banner || !stage) return;
    const publish = () => stage.style.setProperty(CAMPAIGN_BANNER_HEIGHT_VAR, `${banner.offsetHeight}px`);
    publish();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(publish);
    observer?.observe(banner);
    return () => {
      observer?.disconnect();
      stage.style.removeProperty(CAMPAIGN_BANNER_HEIGHT_VAR);
    };
  }, []);

  // The link's entry id is reported with the click and replaced afterwards, so each click is its own Pricing entry.
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const markCheckoutReturn = useCheckoutReturnRefresh(trackingPage, 'bf_banner');
  useEffect(() => {
    if (impressionReported) return;
    impressionReported = true;
    void trackMotion('surface_view', { page_name: trackingPage, area: 'campaign_banner', element: 'banner', campaign_id: BLACK_FRIDAY_CAMPAIGN, hook_id: 'bf_banner' });
  }, [trackingPage]);

  useEffect(() => {
    let timer: number | undefined;
    const stopTimer = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const tick = () => {
      if (document.hidden) {
        stopTimer();
        return;
      }
      if (!blackFridayActive()) {
        stopTimer();
        onExpire?.();
        return;
      }
      setTime(readBlackFridayCountdown());
      if (timer === undefined) {
        timer = window.setInterval(tick, 1000);
      }
    };
    if (!document.hidden) {
      timer = window.setInterval(tick, 1000);
    }
    document.addEventListener('visibilitychange', tick);
    return () => {
      stopTimer();
      document.removeEventListener('visibilitychange', tick);
    };
  }, [onExpire]);

  const pricingHref = campaignPricingUrl(locale, 'openmotion_bf_banner', entryId, { studioId: 'header', modality: 'all' });
  const method = (event: MouseEvent) => event.detail === 0 ? 'keyboard' as const : 'pointer' as const;
  function claimOffer(event: MouseEvent<HTMLAnchorElement>) {
    const clickedEntryId = entryId;
    markCheckoutReturn(clickedEntryId);
    const interactionMethod = method(event);
    // Stamp the click time on the address the browser is about to open, then replace the id for the next click.
    event.currentTarget.href = campaignPricingUrl(locale, 'openmotion_bf_banner', clickedEntryId, { studioId: 'header', modality: 'all' });
    routeUpgradeClick(event, 'openmotion_bf_banner', clickedEntryId, {
      context: { studioId: 'header', modality: 'all' },
      report: destination => void trackMotion('ui_click', { page_name: trackingPage, area: 'campaign_banner', element: 'claim_offer', campaign_id: BLACK_FRIDAY_CAMPAIGN, hook_id: 'bf_banner', entry_id: clickedEntryId, destination, interaction_method: interactionMethod }),
    });
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  }
  function close(event: MouseEvent) {
    void trackMotion('ui_click', { page_name: trackingPage, area: 'campaign_banner', element: 'close_banner', campaign_id: BLACK_FRIDAY_CAMPAIGN, hook_id: 'bf_banner', interaction_method: method(event) });
    onClose();
  }
  const bannerStyle = {
    '--bf-flame-art': `url("${flameArtUrl}")`,
  } as CSSProperties;

  const copy = {
    aria: t('Black Friday campaign banner'),
    timerLabel: t('Ends in'),
    offerBefore: t('Black Friday lowest of the year! '),
    offerHighlight: t('Unlimited Magi-2, Seedream 5.5, DeepSeek v4.1 Flash & more'),
    offerNew: t(' · New: Happywan'),
    offerAfter: t(' · Up to 50% off'),
    bfCta: t('Claim offer'),
    closeLabel: t('Close campaign banner'),
  };

  return (
    <aside ref={bannerRef} className={styles.banner} aria-label={copy.aria} style={bannerStyle}>
      <div className={styles.content}>
        <div className={styles.countdown} role="timer" aria-live="off">
          <span className={styles.timerLabel}>{copy.timerLabel}</span>
          <time className={styles.timer} dateTime={time.datetime}>
            <span className={styles.timerSeg}>{time.hours}</span>
            <span className={styles.timerSep} aria-hidden="true">:</span>
            <span className={styles.timerSeg}>{time.minutes}</span>
            <span className={styles.timerSep} aria-hidden="true">:</span>
            <span className={styles.timerSeg}>{time.seconds}</span>
          </time>
        </div>
        <p className={styles.offer}>
          {copy.offerBefore}
          <b>{copy.offerHighlight}</b>
          {happywanBannerActive() && <HappywanLine text={copy.offerNew} />}
          {copy.offerAfter}
        </p>
        <a className={styles.cta} href={pricingHref} {...pricingLinkTargetProps()} onClick={claimOffer} onAuxClick={event => { if (event.button === 1) claimOffer(event); }}>
          {copy.bfCta}
        </a>
      </div>

      <Button variant="plain" className={styles.close} type="button" aria-label={copy.closeLabel} onClick={close}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </Button>
    </aside>
  );
}

/** Shows the translated "New: Happywan" line with the model name in the banner's orange highlight. */
function HappywanLine({ text }: { text: string }) {
  const at = text.indexOf(HAPPYWAN_MODEL_NAME);
  if (at < 0) return <>{text}</>;
  return <>{text.slice(0, at)}<b>{HAPPYWAN_MODEL_NAME}</b>{text.slice(at + HAPPYWAN_MODEL_NAME.length)}</>;
}
