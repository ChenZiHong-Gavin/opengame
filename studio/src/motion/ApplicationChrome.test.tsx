// @vitest-environment happy-dom
import React, { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';
import { I18nProvider, LOCALE_STORAGE_KEY } from '../i18n/I18n';
import { readStudioUiPreferences } from '../utils/studioUiPreferences';
import { ApplicationAccountMenu } from './ApplicationChrome';
import { SettingsCenter } from './SettingsCenter';
import { SOURCE_UPDATE_COMMAND, SourceUpdateNotice } from './SourceUpdateNotice';
import { gatewayRequest } from './gatewayClient';

vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({ openHome: vi.fn(), openLibrary: vi.fn(), switchingDisabled: false, navigationCollapsed: false }) }));
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account: null }), AccountSettings: () => null }));
vi.mock('./ModelSwitcher', () => ({ ModelSwitcher: () => null }));
vi.mock('./GitHubLink', () => ({ GitHubLink: () => null }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn(async () => ({ version: 'test' })) }));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.mocked(gatewayRequest).mockReset();
  vi.mocked(gatewayRequest).mockImplementation(async () => ({ version: 'test' }));
  history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanupMounted();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.themePreference;
});
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const click = async (element: Element | null) => { expect(element).not.toBeNull(); act(() => (element as HTMLElement).click()); await settle(); };

it('switches the shared locale from the account submenu and keeps settings in sync', async () => {
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings="general" openSettings={() => {}} /><SettingsCenter section="general" onSection={() => {}} openConnections={() => {}} /></I18nProvider>);
  await click(document.querySelector('[aria-label="Account menu"]'));
  const language = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('Language'))!;
  act(() => { language.focus(); language.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  await settle();
  expect(document.querySelector('[role="menu"][aria-label="Language"]')).not.toBeNull();
  await click([...document.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent === '简体中文')!);
  expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
  expect(document.documentElement.lang).toBe('zh-CN');
  expect(document.querySelector('.om-preference-control')?.textContent).toContain('简体中文');
  expect(document.querySelector('.om-settings-main')?.getAttribute('aria-label')).toBe('通用');
  await click(document.querySelector('[aria-label="账户菜单"]'));
  const translatedLanguage = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('语言'))!;
  await click(translatedLanguage);
  expect(document.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent).toBe('简体中文');
});

it('uses the same direct GitHub destinations in the account menu and settings resources', async () => {
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings="help" openSettings={() => {}} /><SettingsCenter section="help" onSection={() => {}} openConnections={() => {}} /></I18nProvider>);
  await settle();
  await click(document.querySelector('[aria-label="Account menu"]'));
  for (const [label, href] of [["What's new", 'https://github.com/nexu-io/openmotion/releases'], ['Feedback', 'https://github.com/nexu-io/openmotion/issues/new/choose']]) {
    const links = [...document.querySelectorAll<HTMLAnchorElement>('a')].filter(link => link.textContent === label);
    expect(links).toHaveLength(2);
    expect(links.every(link => link.href === href && link.target === '_blank' && link.rel.includes('noopener'))).toBe(true);
    expect(links.some(link => link.getAttribute('role') === 'menuitem')).toBe(true);
    expect(links.some(link => link.closest('.om-settings-main'))).toBe(true);
  }
});

it('switches the theme from the appearance submenu without navigating to settings', async () => {
  const openSettings = vi.fn();
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={openSettings} /></I18nProvider>);
  const avatar = document.querySelector('[aria-label="Account menu"]');
  const appearance = () => document.querySelector<HTMLElement>('.om-account-menu [role="menuitem"][aria-haspopup="menu"] .om-menu-label')!
    .closest<HTMLElement>('[role="menuitem"]')!;
  const submenu = () => document.querySelector('[role="menu"][aria-label="Appearance"]');
  const light = () => [...submenu()!.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent === 'Light')!;

  await click(avatar);
  expect(appearance().textContent).toBe('AppearanceDark');
  act(() => {
    appearance().focus();
    appearance().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  await settle();
  expect(submenu()?.querySelector('[aria-checked="true"]')?.textContent).toBe('Dark');
  expect([...submenu()!.querySelectorAll('[role="menuitemradio"]')].map(item => item.textContent)).toEqual(['Light', 'Dark', 'System']);
  await click(light());

  expect(openSettings).not.toHaveBeenCalled();
  expect(document.documentElement.dataset.theme).toBe('paper');
  expect(readStudioUiPreferences().theme).toBe('light');
  await click(avatar);
  expect(appearance().textContent).toBe('AppearanceLight');
  await click(appearance());
  expect(light().getAttribute('aria-checked')).toBe('true');
});

it('shows top-bar SourceUpdateNotice when /api/update/status reports an update, applies it, copies command, and dismisses per commit', async () => {
  const onNotify = vi.fn();
  const writeText = vi.fn(async () => {});
  const originalClipboard = navigator.clipboard;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  vi.mocked(gatewayRequest).mockImplementation(async (path: string, method?: string) => {
    if (path === 'update/status?automatic=1') {
      return {
        status: 'update_available',
        checked: true,
        updateAvailable: true,
        currentCommit: '1111111abcdef',
        remoteCommit: '2222222fedcba',
      };
    }
    if (path === 'update/apply' && method === 'POST') {
      return {
        status: 'updated',
        updated: true,
        restartRequired: true,
        previousCommit: '1111111abcdef',
        currentCommit: '2222222fedcba',
      };
    }
    return { version: 'test' };
  });

  try {
    mountHost(
      <I18nProvider initialLocale="en">
        <SourceUpdateNotice onNotify={onNotify} />
      </I18nProvider>,
    );
    await settle();

    expect(gatewayRequest).toHaveBeenCalledWith('update/status?automatic=1');
    const notice = document.querySelector<HTMLElement>('.om-header-update-notice');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain('Update available');
    // Registered ri-arrow-up-line glyph (must not fall back to ri-question-line)
    expect(notice?.querySelector('.om-header-update-icon path')?.getAttribute('d')).toContain('M13.0001 7.82843V20');

    // Copy update command button copies `npm run update`
    await click(notice!.querySelector('button[aria-label="Copy update command"]'));
    expect(writeText).toHaveBeenCalledWith(SOURCE_UPDATE_COMMAND);
    expect(onNotify).toHaveBeenCalledWith(`Copied update command: ${SOURCE_UPDATE_COMMAND}`, 'info');

    // Click Update -> calls POST update/apply and transitions to Restart to apply
    await click(notice!.querySelector('button.om-header-update-action'));
    expect(gatewayRequest).toHaveBeenCalledWith('update/apply', 'POST');
    expect(notice?.getAttribute('data-phase')).toBe('applied');
    expect(notice?.textContent).toContain('Restart to apply');
    expect(onNotify).toHaveBeenCalledWith(
      'Updated to the latest version. Restart the local server to finish.',
      'info',
    );

    // Dismissing stores remoteCommit in sessionStorage so remount stays quiet for the same commit
    await click(notice!.querySelector('button[aria-label="Dismiss"]'));
    expect(document.querySelector('.om-header-update-notice')).toBeNull();

    cleanupMounted();
    mountHost(
      <I18nProvider initialLocale="en">
        <SourceUpdateNotice onNotify={onNotify} />
      </I18nProvider>,
    );
    await settle();
    expect(document.querySelector('.om-header-update-notice')).toBeNull();
  } finally {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    });
  }
});

it('keeps SourceUpdateNotice hidden when local checkout is already up to date or auto-update is disabled', async () => {
  vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
    if (path === 'update/status?automatic=1') {
      return { status: 'up_to_date', checked: true, updateAvailable: false };
    }
    return { version: 'test' };
  });

  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice />
    </I18nProvider>,
  );
  await settle();
  expect(document.querySelector('.om-header-update-notice')).toBeNull();

  cleanupMounted();
  vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
    if (path === 'update/status?automatic=1') {
      return { status: 'disabled', checked: false, updateAvailable: false, reason: 'disabled_by_env' };
    }
    return { version: 'test' };
  });
  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice />
    </I18nProvider>,
  );
  await settle();
  expect(document.querySelector('.om-header-update-notice')).toBeNull();
});

it('re-shows SourceUpdateNotice on a new session when skipped_ttl reports differing cached commits, and stays hidden when commits match', async () => {
  vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
    if (path === 'update/status?automatic=1') {
      return {
        status: 'skipped_ttl',
        checked: false,
        updateAvailable: false,
        currentCommit: 'aaaa111',
        remoteCommit: 'bbbb222',
      };
    }
    return { version: 'test' };
  });

  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice />
    </I18nProvider>,
  );
  await settle();
  expect(document.querySelector('.om-header-update-notice')?.textContent).toContain('Update available');

  // Matching cached commits under skipped_ttl remain hidden.
  cleanupMounted();
  vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
    if (path === 'update/status?automatic=1') {
      return {
        status: 'skipped_ttl',
        checked: false,
        updateAvailable: false,
        currentCommit: 'bbbb222',
        remoteCommit: 'bbbb222',
      };
    }
    return { version: 'test' };
  });
  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice />
    </I18nProvider>,
  );
  await settle();
  expect(document.querySelector('.om-header-update-notice')).toBeNull();
});
