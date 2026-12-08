import { useCallback, useEffect, useState } from 'react';
import { attributedEntryId, buildPlacementId, currentProductId, type MonetizationModality } from '../../../shared/product-identity';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import { isDesktopApp } from '../utils/platformHost';
import { readActiveTemplateAttribution } from './entitlementAttribution';
import type { ExploreFilters } from './workspacePageRouting';

/**
 * Campaign and monetization links from Studio to the OpenDesign Pricing page.
 *
 * Each link carries the unified 4D `od_*` attribution protocol (`od_origin`, `od_entry_source`, `od_entry_id`,
 * `od_entry_at`, `od_placement_id`, plus `od_campaign_id` during active campaigns) with zero `utm_*` params.
 * Click events keep the raw UUID `entry_id`; OpenGame links add an `opengame-` prefix to `od_entry_id`, which
 * is removed when joining clicks to Pricing visits and payments. No account, installation or device data is
 * placed in the address.
 */
export const BLACK_FRIDAY_CAMPAIGN = 'black_friday_2026';

/**
 * When the campaign shows: the banner, the Pricing badge and the campaign fields on links and events. It runs from
 * 2026-11-21 18:00 to 2026-12-12 00:00 Beijing time, extended from 2026-12-05; the end is also the countdown's end.
 */
export const BLACK_FRIDAY_STARTS_AT = Date.parse('2026-11-21T18:00:00+08:00');
export const BLACK_FRIDAY_ENDS_AT = Date.parse('2026-12-12T00:00:00+08:00');
export function blackFridayActive(now = Date.now()) {
  return now >= BLACK_FRIDAY_STARTS_AT && now < BLACK_FRIDAY_ENDS_AT;
}

/**
 * Explore Black Friday hero takeover window: launches 2026-11-25 20:00 Beijing time and ends right after
 * 2026-12-11 23:59:59 Beijing time (2026-12-12 00:00:00+08:00), restoring the previous Explore layout afterwards.
 */
export const BLACK_FRIDAY_HERO_STARTS_AT = Date.parse('2026-11-25T20:00:00+08:00');
export const BLACK_FRIDAY_HERO_ENDS_AT = BLACK_FRIDAY_ENDS_AT;
export function blackFridayHeroActive(now = Date.now()) {
  return now >= BLACK_FRIDAY_HERO_STARTS_AT && now < BLACK_FRIDAY_HERO_ENDS_AT;
}

export const COUNTDOWN_CYCLE_SECONDS = 12 * 60 * 60; // 12h rolling cycle anchored at 2026-11-21 18:00 +08:00

export function readBlackFridayCountdown(now = Date.now()) {
  const remainingMs = Math.max(0, BLACK_FRIDAY_ENDS_AT - now);
  if (remainingMs <= 0) {
    return { hours: '00', minutes: '00', seconds: '00', datetime: 'PT00H00M00S' };
  }
  const elapsedSec = Math.floor((now - BLACK_FRIDAY_STARTS_AT) / 1000);
  const inCycleSec = ((elapsedSec % COUNTDOWN_CYCLE_SECONDS) + COUNTDOWN_CYCLE_SECONDS) % COUNTDOWN_CYCLE_SECONDS;
  const cycleRemaining = COUNTDOWN_CYCLE_SECONDS - 1 - inCycleSec;
  const untilEndSec = Math.floor((remainingMs - 1) / 1000);
  const remaining = Math.min(cycleRemaining, untilEndSec);
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return {
    hours: hh,
    minutes: mm,
    seconds: ss,
    datetime: `PT${hh}H${mm}M${ss}S`,
  };
}

// A dismissed banner stays hidden for the rest of that local calendar day and returns the next day.
const DISMISSED_ON_KEY = 'openmotion.black-friday-banner.dismissed-on';
export function localDay(now: Date = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
// Kept in memory as well, so a dismissal holds for the day in this page even when storage is unavailable.
let dismissedOnInPage: string | null = null;
export function bannerDismissedToday(now = new Date()) {
  const today = localDay(now);
  if (dismissedOnInPage === today) return true;
  try { return localStorage.getItem(DISMISSED_ON_KEY) === today; } catch { return false; }
}
export function dismissBannerToday(now = new Date()) {
  dismissedOnInPage = localDay(now);
  try { localStorage.setItem(DISMISSED_ON_KEY, dismissedOnInPage); } catch { /* The in-page record still applies. */ }
}
/** Test hook: forget an in-page dismissal. */
export function resetBannerDismissal() { dismissedOnInPage = null; }

/**
 * Re-reads a time-dependent condition every minute, so an open page picks up the campaign start and end and a new day
 * without reloading. React skips the update while the value is unchanged.
 */
export function useMinuteCondition(read: () => boolean) {
  const [value, setValue] = useState(read);
  useEffect(() => {
    setValue(read());
    const timer = window.setInterval(() => setValue(read()), 60_000);
    return () => window.clearInterval(timer);
  }, [read]);
  return [value, setValue] as const;
}
const readBlackFridayActive = () => blackFridayActive();
export const useBlackFridayActive = () => useMinuteCondition(readBlackFridayActive)[0];
const readBlackFridayHeroActive = () => blackFridayHeroActive();
export function useExploreCampaign(filters: ExploreFilters) {
  const [active, setActive] = useMinuteCondition(readBlackFridayHeroActive);
  const expire = useCallback(() => setActive(false), [setActive]);
  return { showHero: active && !filters.community && !filters.medium, expire };
}
export type ExploreCampaign = ReturnType<typeof useExploreCampaign>;
export const shouldShowBlackFridayBanner = () => blackFridayActive() && !bannerDismissedToday();

/** Where the click happened: top banner, header Pricing, or a monetization gate/touchpoint. */
export type CampaignEntrySource =
  | 'openmotion_bf_banner'
  | 'openmotion_header_pricing'
  | 'opengame_balance_gate'
  | 'opengame_concurrency_gate'
  | 'opengame_resolution_gate'
  | 'opengame_studio_free_gate'
  | 'opengame_agent_upgrade'
  | 'opengame_agent_tier_upgrade'
  | 'opengame_agent_billing_attention'
  | 'opengame_publish_unlisted'
  | 'opengame_model_hub_bf_pill'
  | 'opengame_explore_bf_hero'
  | 'opengame_explore_bf_grid';
/** Canonical semantic touchpoint (`EntitlementHookId`) for each Pricing link source. */
const entrySourceHookId: Record<CampaignEntrySource, EntitlementHookId> = {
  openmotion_bf_banner: 'bf_banner',
  openmotion_header_pricing: 'header_pricing',
  opengame_balance_gate: 'balance_gate_topup',
  opengame_concurrency_gate: 'concurrency_gate_upgrade',
  opengame_resolution_gate: 'studio_res_gate',
  opengame_studio_free_gate: 'studio_free_gate',
  opengame_agent_upgrade: 'studio_free_gate',
  opengame_agent_tier_upgrade: 'failure_card_tier_upgrade',
  opengame_agent_billing_attention: 'failure_card_billing_attention',
  opengame_publish_unlisted: 'game_publish_unlisted_upgrade',
  opengame_model_hub_bf_pill: 'model_hub_bf_pill',
  opengame_explore_bf_hero: 'explore_bf_hero',
  opengame_explore_bf_grid: 'explore_bf_grid',
};

const defaultStudioForSource: Record<CampaignEntrySource, string> = {
  openmotion_bf_banner: 'header',
  openmotion_header_pricing: 'header',
  opengame_balance_gate: 'unknown',
  opengame_concurrency_gate: 'unknown',
  opengame_resolution_gate: 'unknown',
  opengame_studio_free_gate: 'assets',
  opengame_agent_upgrade: 'game',
  opengame_agent_tier_upgrade: 'game',
  opengame_agent_billing_attention: 'game',
  opengame_publish_unlisted: 'game',
  opengame_model_hub_bf_pill: 'model_hub',
  opengame_explore_bf_hero: 'explore',
  opengame_explore_bf_grid: 'explore',
};

const gameIdPattern = /^[A-Za-z0-9_.-]{1,128}$/;
const validGameId = (value?: string) => (value && gameIdPattern.test(value) ? value : undefined);
const validTemplateId = (value?: string) => (value && gameIdPattern.test(value) ? value : undefined);

export type CampaignPricingContext = {
  studioId?: string;
  modality?: MonetizationModality;
  gameId?: string;
  templateId?: string;
  at?: Date;
  campaign?: boolean;
};

export function newCampaignEntryId() {
  return crypto.randomUUID();
}

export function campaignPricingUrl(
  locale: string | undefined,
  source: CampaignEntrySource,
  entryId: string,
  atOrContext?: Date | CampaignPricingContext,
  campaignOverride?: boolean,
  contextOverride?: Pick<CampaignPricingContext, 'studioId' | 'modality' | 'gameId' | 'templateId'>,
) {
  const isDate = atOrContext instanceof Date;
  const context: CampaignPricingContext | undefined = isDate ? contextOverride : (atOrContext ?? contextOverride);
  const at = isDate ? atOrContext : (context?.at ?? new Date());
  const campaign = campaignOverride ?? context?.campaign ?? blackFridayActive(at.getTime());
  const active = readActiveTemplateAttribution();
  const gameId = validGameId(context?.gameId) ?? (!context?.templateId ? active?.gameId : undefined);
  const templateId = validTemplateId(context?.templateId) ?? (!gameId ? active?.templateId : undefined);
  const url = new URL((locale ?? '').startsWith('zh') ? 'https://open-design.ai/zh/pricing/' : 'https://open-design.ai/pricing/');
  url.search = new URLSearchParams({
    od_origin: currentProductId(),
    od_entry_source: entrySourceHookId[source],
    od_entry_id: attributedEntryId(entryId),
    od_entry_at: at.toISOString(),
    od_placement_id: buildPlacementId(
      'gui',
      'studio',
      context?.studioId ?? defaultStudioForSource[source],
      context?.modality ?? 'all',
    ),
    ...(campaign ? { od_campaign_id: BLACK_FRIDAY_CAMPAIGN } : {}),
    ...(gameId ? { game_id: gameId } : {}),
    ...(templateId ? { template_id: templateId } : {}),
  }).toString();
  return url.toString();
}

/**
 * The attribution a signed-in upgrade click sends to the local `settings/account/subscription` service, which opens the
 * console plans dialog (`/dashboard?billing=plan`) with the same `od_entry_source`, `od_entry_id` (product-prefixed) and
 * `od_placement_id` this entry's Pricing link carries.
 */
export function campaignPlansAttribution(source: CampaignEntrySource, entryId: string, context?: Pick<CampaignPricingContext, 'studioId' | 'modality' | 'gameId' | 'templateId'>) {
  const active = readActiveTemplateAttribution();
  const gameId = validGameId(context?.gameId) ?? (!context?.templateId ? active?.gameId : undefined);
  const templateId = validTemplateId(context?.templateId) ?? (!gameId ? active?.templateId : undefined);
  return {
    hookId: entrySourceHookId[source],
    entryId,
    studioId: context?.studioId ?? defaultStudioForSource[source],
    modality: context?.modality ?? 'all',
    ...(gameId ? { gameId } : {}),
    ...(templateId ? { templateId } : {}),
  };
}

/**
 * In a top-level browser tab, navigate to Pricing in the same tab so the browser Back button returns straight to
 * OpenMotion. In the Electron desktop app or an embedded iframe, open externally in a new window/tab so the app
 * shell stays intact and X-Frame-Options never blocks the Pricing page.
 */
export function pricingLinkTargetProps(): { target?: '_blank'; rel?: 'noopener noreferrer' } {
  if (typeof window === 'undefined') return {};
  if (isDesktopApp() || window.parent !== window) {
    return { target: '_blank', rel: 'noopener noreferrer' };
  }
  return {};
}
