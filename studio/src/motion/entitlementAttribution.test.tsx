// @vitest-environment happy-dom
import { Activity, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./pageTracking', () => ({ newTrackingId: () => 'id', reportEntitlementRefresh: vi.fn(), settingsEntryFrom: () => undefined }));
const { gatewayRequest } = await import('./gatewayClient');
const { reportEntitlementRefresh } = await import('./pageTracking');
const { useCheckoutReturnRefresh } = await import('./entitlementAttribution');
const { UPGRADE_PLANS_OPENED_EVENT } = await import('./trackingContext');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const entryId = '00000000-0000-4000-8000-000000000001';
const reported = vi.mocked(reportEntitlementRefresh);
let container: HTMLDivElement, root: Root;

/** An entry with no studio of its own (the header banner) mounted before one in the game studio, sharing a hook. */
function Entries({ scoped }: { scoped: boolean }) {
  useCheckoutReturnRefresh('explore', 'bf_banner');
  useCheckoutReturnRefresh('creative_studio', 'bf_banner', scoped ? { studioId: 'game', modality: 'all' } : undefined);
  return null;
}
async function plansOpenedThenReturn(detail: Record<string, unknown>) {
  await act(async () => { window.dispatchEvent(new CustomEvent(UPGRADE_PLANS_OPENED_EVENT, { detail })); });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
}

beforeEach(() => {
  vi.mocked(gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'free' } as never);
  reported.mockClear();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

it('arms only the entry of the clicked studio when entries share a hook', async () => {
  await act(async () => { root.render(<Entries scoped />); });
  await plansOpenedThenReturn({ hookId: 'bf_banner', entryId, studioId: 'game' });
  expect(reported).toHaveBeenCalledOnce();
  expect(reported.mock.calls[0]!.slice(0, 3)).toEqual(['creative_studio', 'bf_banner', entryId]);
  expect(reported.mock.calls[0]![5]).toEqual({ studio_id: 'game', modality: 'all' });
});

it('leaves the event to the entry with no studio of its own when no entry is in the clicked studio', async () => {
  await act(async () => { root.render(<Entries scoped />); });
  await plansOpenedThenReturn({ hookId: 'bf_banner', entryId, studioId: 'header' });
  expect(reported).toHaveBeenCalledOnce();
  expect(reported.mock.calls[0]!.slice(0, 3)).toEqual(['explore', 'bf_banner', entryId]);
});

it('arms one entry only when several without a studio share a hook, and ignores other hooks', async () => {
  await act(async () => { root.render(<Entries scoped={false} />); });
  await plansOpenedThenReturn({ hookId: 'header_pricing', entryId, studioId: 'header' });
  expect(reported).not.toHaveBeenCalled();
  await plansOpenedThenReturn({ hookId: 'bf_banner', entryId, studioId: 'header' });
  expect(reported).toHaveBeenCalledOnce();
});

it('keeps the parent-owned checkout return and post-sign-in re-arm active while Explore is hidden inside React Activity', async () => {
  let markCheckout!: (id: string) => void;

  /** The hero lives inside Explore's keep-alive boundary and defers to the owner that stays mounted. */
  function HeroCheckoutEntry({ onMarkCheckoutReturn }: { onMarkCheckoutReturn: (id: string) => void }) {
    // A child inside the keep-alive boundary never owns the listener when the mounted owner passes its marker down.
    useCheckoutReturnRefresh('explore', 'explore_bf_hero', undefined, { enabled: false });
    expect(onMarkCheckoutReturn).toBe(markCheckout);
    return null;
  }
  function ExploreOwner({ hidden }: { hidden: boolean }) {
    markCheckout = useCheckoutReturnRefresh('explore', 'explore_bf_hero');
    return (
      <Activity mode={hidden ? 'hidden' : 'visible'}>
        <HeroCheckoutEntry onMarkCheckoutReturn={markCheckout} />
      </Activity>
    );
  }

  await act(async () => { root.render(<ExploreOwner hidden={false} />); });

  // User clicks Claim on the Explore hero, then switches away so Explore enters <Activity mode="hidden">.
  markCheckout(entryId);
  await act(async () => { root.render(<ExploreOwner hidden />); });

  // 1. Returning from checkout/sign-in while Explore is hidden still refreshes entitlement once.
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(reported).toHaveBeenCalledTimes(1);
  expect(reported.mock.calls[0]!.slice(0, 3)).toEqual(['explore', 'explore_bf_hero', entryId]);

  // 2. Guest post-sign-in plans open still re-arms and fires on the next focus while Explore remains hidden.
  await act(async () => {
    window.dispatchEvent(new CustomEvent(UPGRADE_PLANS_OPENED_EVENT, { detail: { hookId: 'explore_bf_hero', entryId } }));
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(reported).toHaveBeenCalledTimes(2);
  expect(reported.mock.calls[1]!.slice(0, 3)).toEqual(['explore', 'explore_bf_hero', entryId]);
});

it('does not attach a second listener for a hook the parent already owns', async () => {
  const secondEntryId = '00000000-0000-4000-8000-000000000002';
  let markOwned!: (id: string) => void;
  let markDeferred!: (id: string) => void;
  function ParentAndChild() {
    markOwned = useCheckoutReturnRefresh('explore', 'explore_bf_hero');
    markDeferred = useCheckoutReturnRefresh('explore', 'explore_bf_hero', undefined, { enabled: false });
    return null;
  }

  await act(async () => { root.render(<ParentAndChild />); });

  // The deferred child arms nothing of its own, so one focus reports the parent's entry only.
  markOwned(entryId);
  markDeferred(secondEntryId);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(reported).toHaveBeenCalledOnce();
  expect(reported.mock.calls[0]!.slice(0, 3)).toEqual(['explore', 'explore_bf_hero', entryId]);

  // The deferred child never claims a plans-opened event while the parent owns the hook.
  reported.mockClear();
  await act(async () => {
    window.dispatchEvent(new CustomEvent(UPGRADE_PLANS_OPENED_EVENT, { detail: { hookId: 'explore_bf_hero', entryId: secondEntryId } }));
    await Promise.resolve();
  });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(reported).toHaveBeenCalledTimes(1);
  expect(reported.mock.calls[0]!.slice(0, 3)).toEqual(['explore', 'explore_bf_hero', secondEntryId]);
});
