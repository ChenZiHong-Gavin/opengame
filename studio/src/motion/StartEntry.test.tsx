// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AccountSummary } from '../../../shared/provider-directory';
import { studioEvents } from '../../../tracking/events.ts';
import { validProperties } from '../../../tracking/core.ts';
import { I18nProvider } from '../i18n/I18n';
import { gatewayRequest } from './gatewayClient';
import { StartEntry } from './StartEntry';
import { trackMotion } from './tracking';

vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.mocked(trackMotion).mockClear();
  vi.mocked(gatewayRequest).mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const render = (account: AccountSummary, openAccount = vi.fn()) => {
  act(() => root.render(<I18nProvider initialLocale="zh-CN"><StartEntry account={account} trackingPage="explore" openAccount={openAccount} /></I18nProvider>));
  return openAccount;
};
const button = () => container.querySelector('button')!;

it('starts the OpenDesign sign-in in one click and stays on the current page', async () => {
  vi.mocked(gatewayRequest).mockResolvedValue({ state: 'authorizing' });
  const openAccount = render({ state: 'signed-out' });
  expect(button().textContent).toBe('开始使用');
  await act(async () => { button().click(); });
  const click = vi.mocked(trackMotion).mock.calls.find(([event]) => event === 'ui_click')![1] as Record<string, unknown>;
  expect(click).toMatchObject({ page_name: 'explore', area: 'header', element: 'start_sign_in', hook_id: 'header_signin', entry_id: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  expect(gatewayRequest).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'header_signin', entryId: click.entry_id });
  expect(openAccount).not.toHaveBeenCalled();
  expect(validProperties(studioEvents, 'ui_click', click)).toBe(true);
});

it('still opens Settings > Account when sign-in cannot start, where the reason is shown', async () => {
  vi.mocked(gatewayRequest).mockRejectedValue(new Error('offline'));
  const openAccount = render({ state: 'signed-out' });
  await act(async () => { button().click(); });
  expect(openAccount).toHaveBeenCalledTimes(1);
});

it('reopens the browser sign-in page instead of starting a second sign-in while one is waiting', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const entryId = 'd899471b-7d36-42ea-8512-788e2e32bd40';
  const openAccount = render({ state: 'authorizing', signInEntryId: entryId, authorizationUrl: 'https://open-design.ai/cloud/cli/activate?code=ABCD', consoleUrl: '' });
  expect(button().textContent).toBe('在浏览器中继续');
  await act(async () => { button().click(); });
  expect(gatewayRequest).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledWith('https://open-design.ai/cloud/cli/activate?code=ABCD', '_blank', 'noopener,noreferrer');
  expect(openAccount).not.toHaveBeenCalled();
  const click = vi.mocked(trackMotion).mock.calls.find(([event]) => event === 'ui_click')![1] as Record<string, unknown>;
  expect(click).toMatchObject({ page_name: 'explore', area: 'header', element: 'open_browser_signin', hook_id: 'header_signin', entry_id: entryId });
  expect(validProperties(studioEvents, 'ui_click', click)).toBe(true);
  open.mockRestore();
});

it('opens Settings > Account when sign-in fails as it starts, where the reason and recovery are shown', async () => {
  vi.mocked(gatewayRequest).mockResolvedValue({ state: 'signed-out', errorCode: 'connector_unavailable', consoleUrl: '' });
  const openAccount = render({ state: 'signed-out', consoleUrl: '' });
  await act(async () => { button().click(); });
  expect(openAccount).toHaveBeenCalledTimes(1);
});

it('keeps the activation link closed once the account is finishing sign-in', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    const openAccount = render({ state: 'authorizing', syncing: true, authorizationUrl: 'https://open-design.ai/activate', consoleUrl: '' });
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe('正在完成登录');
    await act(async () => { button().click(); });
    expect(open).not.toHaveBeenCalled();
    expect(openAccount).not.toHaveBeenCalled();
    expect(gatewayRequest).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
});
