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

// happy-dom never reports intersections; entries count as on screen unless a test says otherwise.
class VisibleObserver {
  constructor(private readonly callback: (entries: Array<{ intersectionRatio: number }>) => void) {}
  observe() { this.callback([{ intersectionRatio: 1 }]); }
  disconnect() {}
}
globalThis.IntersectionObserver = VisibleObserver as unknown as typeof IntersectionObserver;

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
    expect(document.body.querySelector('[data-testid="start-entry-waiting-hint"]')).toBeNull();
  } finally { open.mockRestore(); }
});

it('renders the trigger button directly for sidebar sizing and portals a short waiting guide', async () => {
  vi.mocked(gatewayRequest).mockResolvedValue({ state: 'signed-out' });
  render({
    state: 'authorizing',
    signInEntryId: 'd899471b-7d36-42ea-8512-788e2e32bd40',
    authorizationUrl: 'https://open-design.ai/cloud/cli/activate?code=ABCD-1234',
    userCode: 'ABCD-1234',
    browserOpened: false,
    consoleUrl: '',
  });
  // Direct button child preserves `.om-app-sidebar-start-wrap > button` sizing.
  expect(container.querySelector(':scope > button')).not.toBeNull();
  // Waiting hint is portaled to document.body outside overflow:hidden sidebar containers.
  expect(container.querySelector('[data-testid="start-entry-waiting-hint"]')).toBeNull();
  const hint = document.body.querySelector('[data-testid="start-entry-waiting-hint"]')!;
  expect(hint).not.toBeNull();
  expect(hint.textContent).toContain('去浏览器确认登录');
  expect(hint.textContent).toContain('浏览器未打开');
  // Only the instruction, reopen and cancel: the code and link copy stay in Settings > Account.
  expect(hint.textContent).not.toContain('ABCD-1234');
  expect(Array.from(hint.querySelectorAll('button')).map(btn => btn.textContent)).toEqual(['取消']);
  const reopenLink = hint.querySelector('a')!;
  expect(reopenLink.getAttribute('href')).toBe('https://open-design.ai/cloud/cli/activate?code=ABCD-1234');

  const cancelBtn = Array.from(hint.querySelectorAll('button')).find(btn => btn.textContent === '取消')!;
  await act(async () => { cancelBtn.click(); });
  expect(gatewayRequest).toHaveBeenCalledWith('settings/account/cancel', 'POST');
});

it('tells the visitor to approve on the opened page and counts the guide once per sign-in', async () => {
  const waiting: AccountSummary = { state: 'authorizing', signInEntryId: '5d7b0c43-1f0e-4f0a-9d55-5f3f1e3b9c11', authorizationUrl: 'https://open-design.ai/activate', browserOpened: true, consoleUrl: '' };
  render(waiting);
  render(waiting);
  const hint = document.body.querySelector('[data-testid="start-entry-waiting-hint"]')!;
  expect(hint.textContent).toContain('在打开的网页上点击「确认」，然后回到这里。');
  const views = vi.mocked(trackMotion).mock.calls.filter(([event]) => event === 'surface_view').map(([, fields]) => fields as Record<string, unknown>);
  expect(views).toHaveLength(1);
  expect(views[0]).toMatchObject({ area: 'account', element: 'guide', offer_kind: 'sign_in', hook_id: 'header_signin', entry_id: '5d7b0c43-1f0e-4f0a-9d55-5f3f1e3b9c11' });
  expect(validProperties(studioEvents, 'surface_view', views[0]!)).toBe(true);
});

it('keeps the guide closed for an entry clipped off screen, such as the collapsed sidebar', async () => {
  let report: ((entries: Array<{ intersectionRatio: number }>) => void) | undefined;
  const previous = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(callback: (entries: Array<{ intersectionRatio: number }>) => void) { report = callback; }
    observe() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  try {
    render({ state: 'authorizing', signInEntryId: '0b4f2b1e-6f53-4d55-9a8e-3c1c3f6f8a20', authorizationUrl: 'https://open-design.ai/activate', consoleUrl: '' });
    await act(async () => { report!([{ intersectionRatio: 0 }]); });
    expect(document.body.querySelector('[data-testid="start-entry-waiting-hint"]')).toBeNull();
    await act(async () => { report!([{ intersectionRatio: 1 }]); });
    expect(document.body.querySelector('[data-testid="start-entry-waiting-hint"]')).not.toBeNull();
  } finally {
    globalThis.IntersectionObserver = previous;
  }
});
