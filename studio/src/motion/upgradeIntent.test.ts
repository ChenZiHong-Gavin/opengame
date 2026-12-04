// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MouseEvent } from 'react';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./reporting', async (original) => ({ ...(await original<typeof import('./reporting')>()), send: vi.fn() }));
const { gatewayRequest } = await import('./gatewayClient');
const { send } = await import('./reporting');
const { UPGRADE_PLANS_OPENED_EVENT, setMotionSignedIn } = await import('./trackingContext');
const { installUpgradeIntentResume, peekUpgradeIntent, resetUpgradeIntent, resumeUpgradeIntent, saveUpgradeIntent, UPGRADE_INTENT_TTL_MS } = await import('./upgradeIntent');
const { resetPendingUpgradeSignIn, routeUpgradeClick } = await import('./upgradeRouting');
const { campaignPricingUrl } = await import('./campaignAttribution');
const { studioEvents } = await import('../../../tracking/events.ts');
const { validProperties } = await import('../../../tracking/core.ts');

const request = vi.mocked(gatewayRequest);
const entryId = '00000000-0000-4000-8000-000000000002';
const attribution = { hookId: 'agent_media_gate', entryId, studioId: 'game', modality: 'image' } as const;
const plans = { url: 'https://open-design.ai/dashboard?billing=plan', opened: true };
const account = (plan?: string, extra: Record<string, unknown> = {}) => ({ state: 'signed-in', consoleUrl: 'https://open-design.ai', ...(plan ? { plan } : {}), ...extra });
function serve(answers: Record<string, unknown[]>) {
  request.mockImplementation(async (path: string) => {
    const queue = answers[path];
    if (!queue?.length) throw new Error('unexpected ' + path);
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return next as never;
  });
}
const calls = (path: string) => request.mock.calls.filter(call => call[0] === path);
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => { request.mockReset(); vi.mocked(send).mockReset(); resetUpgradeIntent(); });
afterEach(() => { resetUpgradeIntent(); resetPendingUpgradeSignIn(); setMotionSignedIn(undefined); vi.useRealTimers(); vi.restoreAllMocks(); });

it('opens the plans dialog once, with the saved attribution, when the account comes back on Free', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  const opened = vi.fn();
  window.addEventListener(UPGRADE_PLANS_OPENED_EVENT, opened);
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(request).toHaveBeenCalledWith('settings/account/subscription', 'POST', attribution);
  expect((opened.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ hookId: 'agent_media_gate', entryId, studioId: 'game' });
  const [name, props] = vi.mocked(send).mock.calls.find(call => call[0] === 'upgrade_resume_open')!;
  expect(props).toMatchObject({ hook_id: 'agent_media_gate', entry_id: entryId, destination: 'plans_dialog', resume_reason: 'agent_media_sign_in', studio_id: 'game', modality: 'image' });
  expect(validProperties(studioEvents, name as string, props)).toBe(true);
  // Used once: a second sign-in event opens nothing.
  expect(peekUpgradeIntent()).toBeNull();
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(calls('settings/account/subscription')).toHaveLength(1);
  window.removeEventListener(UPGRADE_PLANS_OPENED_EVENT, opened);
});

it('reads the plan with a billing refresh when the first read has none yet', async () => {
  saveUpgradeIntent(attribution, 'upgrade_sign_in_retry');
  serve({ 'settings/account': [account()], 'settings/account?refresh=true': [account('go')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(true);
});

it('drops the note without opening anything for Plus and above', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [account('plus')] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).toBeNull();
  expect(calls('settings/account/subscription')).toHaveLength(0);
});

it('keeps the note while signed out or while billing is unavailable', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [{ state: 'signed-out', consoleUrl: 'https://open-design.ai' }] });
  expect(await resumeUpgradeIntent()).toBe(false);
  serve({ 'settings/account': [account('free', { billingUnavailable: true })] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).not.toBeNull();
  expect(calls('settings/account/subscription')).toHaveLength(0);
});

it('keeps the note when the plan is still unknown or the dialog fails to open, and opens it on a later sign-in event', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [account()], 'settings/account?refresh=true': [new Error('billing read failed')] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).not.toBeNull();
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [new Error('service down')] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).not.toBeNull();
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(peekUpgradeIntent()).toBeNull();
});

it('refreshes billing on return when no entry on screen claims the opened dialog', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans], 'settings/account?refresh=true': [account('plus')] });
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(calls('settings/account?refresh=true')).toHaveLength(0);
  window.dispatchEvent(new Event('focus'));
  await flush(); await flush();
  expect(calls('settings/account?refresh=true')).toHaveLength(1);
  const refresh = vi.mocked(send).mock.calls.find(call => call[0] === 'entitlement_refresh_result')!;
  expect(refresh[1]).toMatchObject({ hook_id: 'agent_media_gate', entry_id: entryId, outcome: 'success', plan_changed: true });
  // One shot.
  window.dispatchEvent(new Event('focus'));
  await flush();
  expect(calls('settings/account?refresh=true')).toHaveLength(1);
});

it('does not reuse a note another tab already used', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  window.localStorage.removeItem('opengame.upgradeIntent.v1');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it('tries once more for a sign-in announced while an attempt was still reading the account', async () => {
  saveUpgradeIntent(attribution, 'upgrade_sign_in_retry');
  let release!: (value: unknown) => void;
  const first = new Promise(resolve => { release = resolve; });
  let reads = 0;
  request.mockImplementation(async (path: string) => {
    if (path === 'settings/account') return (reads++ === 0 ? first : account('free')) as never;
    if (path === 'settings/account/subscription') return plans as never;
    throw new Error('unexpected ' + path);
  });
  const attempt = resumeUpgradeIntent();
  const again = resumeUpgradeIntent();
  release({ state: 'authorizing', consoleUrl: 'https://open-design.ai' });
  expect(await attempt).toBe(true);
  expect(await again).toBe(true);
  expect(calls('settings/account/subscription')).toHaveLength(1);
});

it('keeps the in-memory note when it could not be written to storage', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  expect(peekUpgradeIntent()).toMatchObject({ reason: 'agent_media_sign_in' });
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(true);
});

it('expires after 30 minutes', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  vi.setSystemTime(Date.now() + UPGRADE_INTENT_TTL_MS + 1000);
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it('resumes on a sign-in announced anywhere once installed, and only once for both announcers', async () => {
  serve({ 'settings/account': [{ state: 'signed-out', consoleUrl: 'https://open-design.ai' }] });
  installUpgradeIntentResume();
  await flush();
  saveUpgradeIntent(attribution, 'upgrade_sign_in_retry');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  // The header and the sidebar both announce the same sign-in.
  window.dispatchEvent(new Event('motion:account-changed'));
  window.dispatchEvent(new Event('motion:account-changed'));
  await flush(); await flush(); await flush();
  expect(calls('settings/account/subscription')).toHaveLength(1);
});

it('remembers an upgrade click whose sign-in was cancelled, and a newer upgrade click replaces it', async () => {
  vi.useFakeTimers();
  setMotionSignedIn(false);
  serve({
    'settings/account': [{ state: 'signed-out', consoleUrl: 'https://open-design.ai' }, { state: 'authorizing', consoleUrl: 'https://open-design.ai' }, { state: 'signed-out', consoleUrl: 'https://open-design.ai' }],
    'settings/account/login': [{ state: 'authorizing', consoleUrl: 'https://open-design.ai' }],
  });
  const anchor = () => {
    const a = document.createElement('a');
    a.href = campaignPricingUrl('en', 'openmotion_header_pricing', entryId);
    return { currentTarget: a, preventDefault: vi.fn() } as unknown as MouseEvent<HTMLAnchorElement>;
  };
  routeUpgradeClick(anchor(), 'openmotion_header_pricing', entryId, { context: { studioId: 'header', modality: 'all' } });
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(1500);
  await vi.advanceTimersByTimeAsync(1500);
  // Nothing opened behind the visitor's back, but the upgrade is remembered with the click's own attribution.
  expect(calls('settings/account/subscription')).toHaveLength(0);
  expect(peekUpgradeIntent()).toMatchObject({ reason: 'upgrade_sign_in_retry', attribution: { hookId: 'header_pricing', entryId } });
  // A newer upgrade click lands by itself: the remembered one gives way.
  serve({ 'settings/account': [{ state: 'signed-out', consoleUrl: 'https://open-design.ai' }], 'settings/account/login': [{ state: 'authorizing', consoleUrl: 'https://open-design.ai' }] });
  routeUpgradeClick(anchor(), 'openmotion_header_pricing', entryId, { context: { studioId: 'header', modality: 'all' } });
  expect(peekUpgradeIntent()).toBeNull();
});
