// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { MAGI2_MODAL_DISMISSED_STORAGE_NAME, MAGI2_MODAL_SEEN_COOKIE } from './magi2LaunchModalConfig';

vi.mock('./AccountSettings', () => ({
  useAccountSummary: () => ({ account: { state: 'signed-out' }, error: false, refresh: vi.fn(), setAccount: vi.fn() }),
}));
vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('./entitlementAttribution', async importOriginal => {
  const actual = await importOriginal<typeof import('./entitlementAttribution')>();
  return { ...actual, useCheckoutReturnRefresh: () => vi.fn() };
});

import { Magi2LaunchModal } from './Magi2LaunchModal';
import { isMagi2ModalRouteSuppressed } from './magi2LaunchModalSuppression';
import { trackMotion } from './tracking';
import { isWorkspacePageOpen } from '../router/routeRegistry';
import { readWorkspacePage } from './workspacePageRouting';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const modal = () => document.querySelector('[data-testid="magi2-launch-modal"]');
const seenCookie = () => document.cookie.includes(`${MAGI2_MODAL_SEEN_COOKIE}=`);

function clearCookies() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

/** Mirrors WorkspaceFrame: the modal stays mounted across navigation and only its `suppressed` prop changes. */
function renderAt(pathname: string, search = '') {
  const page = readWorkspacePage(search, '', pathname);
  act(() => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <Magi2LaunchModal trackingPage="creative_studio" suppressed={isMagi2ModalRouteSuppressed(page, !isWorkspacePageOpen(page, false))} />
      </I18nProvider>,
    );
  });
  act(() => vi.advanceTimersToNextFrame());
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-27T12:00:00+08:00'));
  vi.mocked(trackMotion).mockClear();
  clearCookies();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearCookies();
  window.sessionStorage.clear();
  delete document.documentElement.dataset.magi2ModalOpen;
  vi.useRealTimers();
});

describe('isMagi2ModalRouteSuppressed', () => {
  // Mirrors WorkspaceFrame: the editor route is the one with no workspace page open, library overlay or not.
  const suppressedAt = (pathname: string, search = '') => {
    const page = readWorkspacePage(search, '', pathname);
    return isMagi2ModalRouteSuppressed(page, !isWorkspacePageOpen(page, false));
  };

  it('suppresses every Settings surface', () => {
    expect(suppressedAt('/settings/providers')).toBe(true);
    expect(suppressedAt('/settings')).toBe(true);
    expect(suppressedAt('/', '?page=settings&section=providers')).toBe(true);
    expect(suppressedAt('/', '?page=mcp')).toBe(true);
    expect(suppressedAt('/', '?page=brand-kit')).toBe(true);
  });

  it('suppresses the project editor and open work (agent chat, game project, design project)', () => {
    expect(suppressedAt('/editor/project-1')).toBe(true);
    // A template library or template detail opened from the editor is an overlay on the same route.
    expect(suppressedAt('/editor/project-1', '?templates=1')).toBe(true);
    expect(suppressedAt('/editor/project-1', '?template=some-template')).toBe(true);
    expect(suppressedAt('/', '?page=agent&chat=chat-1')).toBe(true);
    expect(suppressedAt('/', '?page=game&game=game-1')).toBe(true);
    expect(suppressedAt('/', '?page=design&designProject=project-1')).toBe(true);
  });

  it('allows home, Explore and landing pages', () => {
    expect(suppressedAt('/')).toBe(false);
    expect(suppressedAt('/', '?page=agent')).toBe(false);
    expect(suppressedAt('/', '?page=explore')).toBe(false);
    expect(suppressedAt('/', '?page=game')).toBe(false);
  });
});

describe('Magi2LaunchModal on a first visit that lands on Settings', () => {
  it('does not open on /settings/providers and does not spend the first-visit exposure', () => {
    renderAt('/settings/providers');

    expect(modal()).toBeNull();
    expect(seenCookie()).toBe(false);
    expect(window.sessionStorage.getItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME)).toBeNull();
    expect(vi.mocked(trackMotion)).not.toHaveBeenCalledWith('surface_view', expect.anything());
  });

  it('opens once after the user leaves Settings for home', () => {
    renderAt('/settings/providers');
    expect(modal()).toBeNull();

    renderAt('/');
    expect(modal()).toBeTruthy();
    expect(seenCookie()).toBe(true);
    expect(vi.mocked(trackMotion).mock.calls.filter(([event]) => event === 'surface_view')).toHaveLength(1);
  });

  it('stays closed after it was dismissed, on home and after a reload', () => {
    renderAt('/settings/providers');
    renderAt('/');
    const close = document.querySelector<HTMLButtonElement>('[data-testid="magi2-launch-modal-close"]')!;
    act(() => close.click());
    act(() => vi.advanceTimersByTime(320));
    expect(modal()).toBeNull();

    renderAt('/settings/providers');
    renderAt('/');
    expect(modal()).toBeNull();

    // A fresh mount (page reload) reads the fatigue marker and stays closed.
    act(() => root.unmount());
    root = createRoot(host);
    renderAt('/');
    expect(modal()).toBeNull();
  });
});
