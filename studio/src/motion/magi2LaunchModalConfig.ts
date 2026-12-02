import { attributedEntryId, buildPlacementId, currentProductId, type ProductId } from '../../../shared/product-identity';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import type { Locale, Translate } from '../i18n/I18n';
import {
  BLACK_FRIDAY_CAMPAIGN,
  BLACK_FRIDAY_ENDS_AT,
  BLACK_FRIDAY_STARTS_AT,
  COUNTDOWN_CYCLE_SECONDS,
  blackFridayActive,
  localDay,
} from './campaignAttribution';

export const MAGI2_MODAL_CAMPAIGN_ID = BLACK_FRIDAY_CAMPAIGN;
export const MAGI2_MODAL_SEEN_COOKIE = 'od_bf_magi2_modal_seen';
export const MAGI2_MODAL_SEEN_PARAM = 'od_bf_seen';
export const MAGI2_MODAL_DISMISSED_STORAGE_NAME = 'od_bf_magi2_modal_seen';
export const MAGI2_MODAL_OPEN_EVENT = 'om:magi2-modal-change';
export const MAGI2_MODAL_VIDEO_URL = 'https://open-design.ai/black-friday-modal/magi2-planet-6s.mp4';
export const DEFAULT_CONSOLE_PLAN_URL = 'https://open-design.ai/cloud/dashboard?billing=plan';

const COUNTDOWN_CYCLE_MS = COUNTDOWN_CYCLE_SECONDS * 1000;

const CLOUD_QUERY_CONTROL_PARAMS = new Set([
  'billing', 'checkout', 'plan', 'interval', 'workspaceId', 'cloud_console_base',
  'od_origin', 'od_entry_id', 'od_entry_source', 'od_entry_at', 'od_conversion_source',
  'od_device_id', 'od_placement_id', 'od_campaign_id',
  'auth_token', 'token', 'access_token', 'id_token', 'code', 'state', 'od_auth', 'od_flow', 'od_flow_at',
  'redirect', 'return_to', 'email',
  MAGI2_MODAL_SEEN_PARAM, 'bf_modal_preview', 'bf_modal_variant',
]);

export type ModalScriptKind = 'zh' | 'cjk' | 'latin';

export interface Magi2ModalDescSegment {
  text: string;
  strong?: boolean;
}

export interface Magi2ModalCopy {
  script: ModalScriptKind;
  dialogLabel: string;
  eyebrow: string;
  headline: string;
  description: readonly Magi2ModalDescSegment[];
  cta: string;
  countdownPrefix: string;
  closeLabel: string;
}

export const MAGI2_MODAL_DESCRIPTION_SOURCE =
  '1080p cinema video with native audio is live on OpenDesign. Unlock **7 days unlimited** on **any annual plan**, with Black Friday plans **up to 50% OFF**.';

export function modalScriptKind(locale: Locale): ModalScriptKind {
  if (locale.startsWith('zh')) return 'zh';
  if (locale === 'ja' || locale === 'ko') return 'cjk';
  return 'latin';
}

export function parseMagi2ModalDescription(text: string): Magi2ModalDescSegment[] {
  const segments: Magi2ModalDescSegment[] = [];
  const pattern = /\*\*([^*]+)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index) });
    }
    segments.push({ text: match[1], strong: true });
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex) });
  }
  return segments;
}

/**
 * OpenGame A/B test (2026-12-01): OpenGame no longer shows the MAGI-2 video benefit, which does not match
 * game creators. Each OpenGame device is assigned once to one of two game-oriented benefits; OpenMotion keeps
 * the MAGI-2 modal. Each arm has its own hook_id, so modal views, closes, claims and payments
 * stay separable from each other and from the top Black Friday banner (`bf_banner`). Checkout keeps the
 * AMR-registered `od_entry_source=bf_banner`; payments split by arm through the claim click's `entry_id`.
 */
export const OPENGAME_MODAL_VARIANTS = ['image_unlimited', 'annual_discount'] as const;
export type OpenGameModalVariant = (typeof OPENGAME_MODAL_VARIANTS)[number];
export type Magi2ModalArm = 'magi2' | OpenGameModalVariant;
export const OPENGAME_MODAL_VARIANT_STORAGE_NAME = 'od_og_bf_modal_variant';
export const OPENGAME_MODAL_VARIANT_PARAM = 'bf_modal_variant';

const MODAL_ARM_HOOK_IDS: Record<Magi2ModalArm, EntitlementHookId> = {
  magi2: 'bf_banner',
  image_unlimited: 'bf_modal_image',
  annual_discount: 'bf_modal_discount',
};

export function modalArmHookId(arm: Magi2ModalArm): EntitlementHookId {
  return MODAL_ARM_HOOK_IDS[arm];
}

function parseOpenGameModalVariant(value: unknown): OpenGameModalVariant | undefined {
  return (OPENGAME_MODAL_VARIANTS as readonly unknown[]).includes(value) ? (value as OpenGameModalVariant) : undefined;
}

/** Sticky 50/50 assignment per browser profile; a preview URL may pin an arm without persisting it. */
export function readOpenGameModalVariant(
  options?: { search?: string; storage?: Pick<Storage, 'getItem' | 'setItem'> | null; random?: () => number },
): OpenGameModalVariant {
  try {
    const raw = options?.search ?? (typeof window !== 'undefined' ? window.location.search : '');
    const forced = parseOpenGameModalVariant(new URLSearchParams(raw).get(OPENGAME_MODAL_VARIANT_PARAM));
    if (forced) return forced;
  } catch {
    // Ignore malformed search strings.
  }
  let storage: Pick<Storage, 'getItem' | 'setItem'> | null = null;
  try {
    storage = options?.storage !== undefined ? options.storage : typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    storage = null;
  }
  try {
    const stored = parseOpenGameModalVariant(storage?.getItem(OPENGAME_MODAL_VARIANT_STORAGE_NAME));
    if (stored) return stored;
  } catch {
    // Ignore storage unavailability.
  }
  const assigned: OpenGameModalVariant = (options?.random ?? Math.random)() < 0.5 ? 'image_unlimited' : 'annual_discount';
  try {
    storage?.setItem(OPENGAME_MODAL_VARIANT_STORAGE_NAME, assigned);
  } catch {
    // Without storage the arm stays fixed for this mounted modal only.
  }
  return assigned;
}

export function resolveMagi2ModalArm(productId: ProductId = currentProductId(), search?: string): Magi2ModalArm {
  return productId === 'opengame' ? readOpenGameModalVariant({ search }) : 'magi2';
}

export const OPENGAME_IMAGE_MODAL_DESCRIPTION_SOURCE =
  'Draw characters, scenes and props for your game: an annual **Go Pro or Go Max** plan unlocks **7×24h unlimited GPT Image 2.0, Nano Banana 2 and Seedream 5.5 / 5.0** from purchase, with annual plans **up to 50% OFF** in year one.';
export const OPENGAME_DISCOUNT_MODAL_DESCRIPTION_SOURCE =
  '**7 days unlimited DeepSeek V4.1 Flash**. Annual plans add **7 days unlimited GPT Image 2.0, Nano Banana 2 and Seedream 5.5 / 5.0**, **up to 50% OFF** in year one. Go Pro & Max only.';

export function resolveMagi2ModalCopy(locale: Locale, t: Translate, arm: Magi2ModalArm = 'magi2'): Magi2ModalCopy {
  if (arm === 'image_unlimited') {
    return {
      script: modalScriptKind(locale),
      dialogLabel: t('Black Friday: 7 days unlimited image generation for game assets'),
      eyebrow: t('7 Days Unlimited!'),
      headline: t('Game Assets · 7 Days Unlimited Images'),
      description: parseMagi2ModalDescription(t(OPENGAME_IMAGE_MODAL_DESCRIPTION_SOURCE)),
      cta: t('Start Unlimited'),
      countdownPrefix: t('Ends in', undefined, 'MAGI-2 modal'),
      closeLabel: t('Close Black Friday popup'),
    };
  }
  if (arm === 'annual_discount') {
    return {
      script: modalScriptKind(locale),
      dialogLabel: t('Black Friday: up to 50% off plans for game creators'),
      eyebrow: t('Lowest Price of the Year'),
      headline: t('Keep Building Without Running Out of Quota'),
      description: parseMagi2ModalDescription(t(OPENGAME_DISCOUNT_MODAL_DESCRIPTION_SOURCE)),
      cta: t('Claim 50% Off'),
      countdownPrefix: t('Ends in', undefined, 'MAGI-2 modal'),
      closeLabel: t('Close Black Friday popup'),
    };
  }
  return {
    script: modalScriptKind(locale),
    dialogLabel: t('MAGI-2 first launch 7 days unlimited Black Friday offer'),
    eyebrow: t('7 Days Unlimited!'),
    headline: t('First Launch · MAGI-2'),
    description: parseMagi2ModalDescription(t(MAGI2_MODAL_DESCRIPTION_SOURCE)),
    cta: t('Start Unlimited'),
    countdownPrefix: t('Ends in', undefined, 'MAGI-2 modal'),
    closeLabel: t('Close MAGI-2 launch popup'),
  };
}

export function isMagi2PreviewForced(search?: string): boolean {
  try {
    const raw = search ?? (typeof window !== 'undefined' ? window.location.search : '');
    return new URLSearchParams(raw).get('bf_modal_preview') === '1';
  } catch {
    return false;
  }
}

export function readMagi2CountdownParts(
  nowMs = Date.now(),
  forcePreview = false,
): readonly [number, number, number, number] {
  const totalLeftMs = Math.max(0, BLACK_FRIDAY_ENDS_AT - nowMs);
  const elapsedMs = Math.max(0, nowMs - BLACK_FRIDAY_STARTS_AT);
  let remMs = COUNTDOWN_CYCLE_MS - (elapsedMs % COUNTDOWN_CYCLE_MS);
  if (remMs <= 0) remMs = COUNTDOWN_CYCLE_MS;
  if (!forcePreview && totalLeftMs > 0) {
    remMs = Math.min(remMs, totalLeftMs);
  }
  const totalSec = Math.floor(remMs / 1000);
  return [
    Math.floor(totalSec / 3600),
    Math.floor((totalSec % 3600) / 60),
    totalSec % 60,
    Math.floor((remMs % 1000) / 10),
  ] as const;
}

export function readMagi2SeenCookie(cookieSource?: string): boolean {
  try {
    const raw = cookieSource ?? (typeof document !== 'undefined' ? document.cookie || '' : '');
    return new RegExp(`(?:^|;\\s*)${MAGI2_MODAL_SEEN_COOKIE}=1(?:;|$)`).test(raw);
  } catch {
    return false;
  }
}

function cookieScopeAttrs(): string {
  const host = window.location.hostname || '';
  const domainAttr = /(^|\.)open-design\.ai$/i.test(host) ? '; domain=.open-design.ai' : '';
  const secureAttr = window.location.protocol === 'https:' ? '; Secure' : '';
  return `; path=/${domainAttr}; SameSite=Lax${secureAttr}`;
}

/** Next local midnight: the modal shows at most once per device per calendar day. */
export function endOfLocalDay(now: Date = new Date()): Date {
  const end = new Date(now.getTime());
  end.setHours(24, 0, 0, 0);
  return end;
}

/** Local calendar day key (YYYY-MM-DD) stored in sessionStorage so an open tab also resets at midnight. */
export function localDayKey(now: Date = new Date()): string {
  return localDay(now);
}

/** Cap the modal at once per device per day; the cookie survives browser restarts until local midnight. */
export function writeMagi2SeenCookie(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  try {
    document.cookie = `${MAGI2_MODAL_SEEN_COOKIE}=1; expires=${endOfLocalDay().toUTCString()}${cookieScopeAttrs()}`;
  } catch {
    // Ignore cookie write errors in restricted browser contexts.
  }
}

export function isMagi2SuppressedByFatigue(): boolean {
  if (typeof window === 'undefined') return false;
  let fromParam = false;
  try {
    const here = new URL(window.location.href);
    if (here.searchParams.get(MAGI2_MODAL_SEEN_PARAM) === '1') {
      fromParam = true;
      here.searchParams.delete(MAGI2_MODAL_SEEN_PARAM);
      window.history.replaceState(window.history.state, '', here.pathname + here.search + here.hash);
    }
  } catch {
    // Ignore URL/history failures.
  }
  if (fromParam) {
    writeMagi2SeenCookie();
    try { window.sessionStorage.setItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME, localDayKey()); } catch { /* ignore */ }
    return true;
  }
  if (readMagi2SeenCookie()) return true;
  try {
    if (window.sessionStorage.getItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME) === localDayKey()) return true;
  } catch {
    // Ignore storage unavailability.
  }
  return false;
}

export function markMagi2ModalSeen(): void {
  writeMagi2SeenCookie();
  try { window.sessionStorage.setItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME, localDayKey()); } catch { /* ignore */ }
}

export function isMagi2ModalOpen(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.magi2ModalOpen === 'true';
}

export function setMagi2ModalOpenSignal(open: boolean): void {
  if (typeof document !== 'undefined') {
    if (open) document.documentElement.dataset.magi2ModalOpen = 'true';
    else delete document.documentElement.dataset.magi2ModalOpen;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MAGI2_MODAL_OPEN_EVENT, { detail: { open } }));
  }
}

/**
 * Only skip the Explore Black Friday Hero intro when the MAGI-2 modal is already open
 * or explicitly preview-forced; otherwise let the Hero play and collapse via MAGI2_MODAL_OPEN_EVENT
 * if/when the modal actually opens so already-dismissed sessions and externally suppressed hosts
 * keep the Hero intro intact.
 */
export function shouldSkipExploreHeroIntro(): boolean {
  return isMagi2ModalOpen() || isMagi2PreviewForced();
}

/**
 * Build the direct Cloud Console plan URL (`https://open-design.ai/cloud/dashboard?billing=plan`)
 * carrying OpenGame attribution + incoming marketing query parameters while stripping protocol control params.
 */
export function buildMagi2ConsolePlanUrl(
  entryId: string,
  options?: {
    at?: Date;
    locationHref?: string;
    campaign?: boolean;
  },
): string {
  const at = options?.at ?? new Date();
  const campaign = options?.campaign ?? blackFridayActive(at.getTime());
  const target = new URL(DEFAULT_CONSOLE_PLAN_URL);

  target.searchParams.set('billing', 'plan');
  target.searchParams.set('od_origin', currentProductId());
  target.searchParams.set('od_entry_source', 'bf_banner');
  target.searchParams.set('od_entry_id', attributedEntryId(entryId));
  target.searchParams.set('od_entry_at', at.toISOString());
  target.searchParams.set('od_placement_id', buildPlacementId('gui', 'studio', 'explore', 'all'));
  if (campaign) {
    target.searchParams.set('od_campaign_id', BLACK_FRIDAY_CAMPAIGN);
  }

  const rawHref = options?.locationHref ?? (typeof window !== 'undefined' ? window.location.href : undefined);
  if (rawHref) {
    try {
      const current = new URL(rawHref);
      const owned = new Set([...target.searchParams.keys(), ...CLOUD_QUERY_CONTROL_PARAMS]);
      for (const [key, value] of current.searchParams) {
        if (!owned.has(key)) target.searchParams.append(key, value);
      }
      target.searchParams.set('od_bf_source_origin', current.origin);
      target.searchParams.set('od_bf_source_path', current.pathname);
      target.searchParams.set('od_bf_placement', 'black_friday_modal');
    } catch {
      // Ignore malformed locationHref.
    }
  }

  return target.toString();
}
