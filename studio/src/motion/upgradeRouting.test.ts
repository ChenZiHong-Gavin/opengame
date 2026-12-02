// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MouseEvent } from 'react';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
const { gatewayRequest } = await import('./gatewayClient');
const { setMotionSignedIn } = await import('./trackingContext');
const { routeUpgradeClick, upgradeDestination } = await import('./upgradeRouting');
const { campaignPricingUrl } = await import('./campaignAttribution');
const { studioEvents } = await import('../../../tracking/events.ts');
const { validProperties } = await import('../../../tracking/core.ts');

const request = vi.mocked(gatewayRequest);
const entryId = '00000000-0000-4000-8000-000000000001';
function clickOn(href: string) {
  const anchor = document.createElement('a');
  anchor.href = href;
  const event = { currentTarget: anchor, defaultPrevented: false, preventDefault: vi.fn() };
  return event as unknown as MouseEvent<HTMLAnchorElement> & { preventDefault: ReturnType<typeof vi.fn> };
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => { request.mockReset(); vi.spyOn(window, 'open').mockReturnValue(null); });
afterEach(() => { setMotionSignedIn(undefined); vi.restoreAllMocks(); });

it('keeps a guest, or an account not known yet, on the Pricing link', () => {
  for (const state of [false, undefined]) {
    setMotionSignedIn(state);
    const event = clickOn(campaignPricingUrl('zh-CN', 'openmotion_header_pricing', entryId));
    const report = vi.fn();
    routeUpgradeClick(event, 'openmotion_header_pricing', entryId, { context: { studioId: 'header', modality: 'all' }, report });
    expect(report).toHaveBeenCalledWith('landing_pricing');
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(upgradeDestination()).toBe('landing_pricing');
  }
  expect(request).not.toHaveBeenCalled();
});

it('opens the console plans dialog for a signed-in account with the attribution of the Pricing link', async () => {
  setMotionSignedIn(true);
  request.mockResolvedValue({ url: 'https://open-design.ai/dashboard?billing=plan', opened: true });
  const pricing = campaignPricingUrl('en', 'opengame_publish_unlisted', entryId, { studioId: 'game', modality: 'all' });
  const event = clickOn(pricing);
  const report = vi.fn();
  routeUpgradeClick(event, 'opengame_publish_unlisted', entryId, { context: { studioId: 'game', modality: 'all' }, report });
  expect(event.preventDefault).toHaveBeenCalled();
  // Reported once the dialog opened, not at click time.
  expect(report).not.toHaveBeenCalled();
  await flush();
  expect(report).toHaveBeenCalledExactlyOnceWith('amr_plans');
  // Same od_entry_source / od_entry_id / od_placement_id as the Pricing link: the service builds them from these fields.
  expect(request).toHaveBeenCalledWith('settings/account/subscription', 'POST', { hookId: 'game_publish_unlisted_upgrade', entryId, studioId: 'game', modality: 'all' });
  expect(new URL(pricing).searchParams.get('od_entry_source')).toBe('game_publish_unlisted_upgrade');
  expect(window.open).not.toHaveBeenCalled();
});

it('honours an entry that knows its own sign-in state, and falls back to Pricing when the service fails', async () => {
  setMotionSignedIn(undefined);
  request.mockRejectedValue(new Error('offline'));
  const pricing = campaignPricingUrl('en', 'opengame_agent_upgrade', entryId, { studioId: 'game', modality: 'all' });
  const report = vi.fn();
  routeUpgradeClick(clickOn(pricing), 'opengame_agent_upgrade', entryId, { context: { studioId: 'game', modality: 'all' }, signedIn: true, report });
  await flush();
  expect(window.open).toHaveBeenCalledWith(pricing, '_blank', 'noopener,noreferrer');
  // The click landed on Pricing, so it reports Pricing.
  expect(report).toHaveBeenCalledExactlyOnceWith('landing_pricing');
});

it('opens the returned address in a new tab when the service could not launch a browser', async () => {
  setMotionSignedIn(true);
  request.mockResolvedValue({ url: 'https://open-design.ai/login?intentId=abc', opened: false });
  const report = vi.fn();
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', entryId, { report });
  await flush();
  expect(window.open).toHaveBeenCalledWith('https://open-design.ai/login?intentId=abc', '_blank', 'noopener,noreferrer');
  expect(report).toHaveBeenCalledExactlyOnceWith('amr_plans');
});

it('registers destination in the closed click schema', () => {
  expect(validProperties(studioEvents, 'ui_click', { page_name: 'studio', area: 'header', element: 'open_pricing', destination: 'amr_plans' })).toBe(true);
  expect(validProperties(studioEvents, 'ui_click', { page_name: 'studio', area: 'header', element: 'open_pricing', destination: 'checkout' })).toBe(false);
});
