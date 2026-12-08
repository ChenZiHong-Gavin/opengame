// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const reportedEvents = vi.hoisted(() => [] as Array<{ event: string; properties: Record<string, unknown> }>);

vi.mock('../motion/reporting', async importOriginal => {
  const actual = await importOriginal<typeof import('../motion/reporting')>();
  return {
    ...actual,
    send: vi.fn((event: string, properties: Record<string, unknown>) => {
      reportedEvents.push({ event, properties });
    }),
  };
});

import { I18nProvider } from '../i18n/I18n';
import { publishAccountAttribution } from '../motion/pageTracking';
import { buildShareOnXUrl, WebPublishPopover } from './WebPublishPopover';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flushUi(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  reportedEvents.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  vi.restoreAllMocks();
});

it('signs in with OpenDesign in-place and automatically deploys and copies the live share link', async () => {
  let signedIn = false;
  let published = false;
  const shareUrl = 'https://open-design.app/artifact/11111111-1111-5111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const fetchCalls: string[] = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push(`${method} ${url}`);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: signedIn ? 'signed-in' : 'signed-out',
        ...(signedIn ? { user: { id: 'u1', email: 'maker@example.com' } } : {}),
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.endsWith('/motion-api/settings/account/login') && method === 'POST') {
      signedIn = true;
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u1', email: 'maker@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.endsWith('/motion-api/web-publish/game/g1') && method === 'GET') {
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g1',
        projectId: 'g1',
        title: 'Star Drift',
        accountSignedIn: signedIn,
        accountState: signedIn ? 'signed-in' : 'signed-out',
        freshness: published ? 'fresh' : 'unknown',
        fileCount: 3,
        totalBytes: 2048,
        bundledAssetCount: 1,
        entryPath: 'index.html',
        publications: [],
        deployments: [],
        active: published
          ? {
              schemaVersion: 1,
              targetKind: 'game',
              targetId: 'g1',
              cloudProjectId: '11111111-1111-5111-8111-111111111111',
              projectId: 'g1',
              filePath: 'index.html',
              entryPath: 'index.html',
              name: 'Star Drift',
              workspaceId: 'ws_1',
              workspaceName: 'Maker Personal',
              ownerMemberId: 'm_1',
              resourceId: 'res_1',
              sourceFileId: 'sf_1',
              sourceKey: 'sk_1',
              slug: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              version: 1,
              versionId: 'v1',
              status: 'published',
              url: shareUrl,
              publishedAt: 1700000000000,
              updatedAt: 1700000000000,
              fileCount: 3,
              totalBytes: 2048,
              bundledAssetCount: 1,
              contentFingerprint: 'fp-1',
              sourceRevision: '1',
            }
          : null,
      });
    }
    if (url.endsWith('/motion-api/web-publish/game/g1') && method === 'POST') {
      published = true;
      const pub = {
        schemaVersion: 1,
        targetKind: 'game',
        targetId: 'g1',
        cloudProjectId: '11111111-1111-5111-8111-111111111111',
        projectId: 'g1',
        filePath: 'index.html',
        entryPath: 'index.html',
        name: 'Star Drift',
        workspaceId: 'ws_1',
        workspaceName: 'Maker Personal',
        ownerMemberId: 'm_1',
        resourceId: 'res_1',
        sourceFileId: 'sf_1',
        sourceKey: 'sk_1',
        slug: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        version: 1,
        versionId: 'v1',
        status: 'published',
        url: shareUrl,
        publishedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileCount: 3,
        totalBytes: 2048,
        bundledAssetCount: 1,
        contentFingerprint: 'fp-1',
        sourceRevision: '1',
      };
      return jsonResponse({ publication: pub, deployment: pub, url: shareUrl, updated: false });
    }
    if (url.includes('/motion-api/providers')) {
      return jsonResponse({ providers: [] });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  const notifications: string[] = [];
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover
          targetKind="game"
          targetId="g1"
          title="Star Drift"
          onNotify={msg => notifications.push(msg)}
        />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  expect(trigger).toBeTruthy();

  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  expect(popover).toBeTruthy();
  expect(popover.textContent).toContain('Share');
  const signInBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Sign in with OpenDesign'),
  ) as HTMLButtonElement;
  expect(signInBtn).toBeTruthy();

  await act(async () => {
    signInBtn.click();
  });
  await flushUi();

  expect(fetchCalls).toContain('POST /motion-api/settings/account/login');
  expect(fetchCalls).toContain('POST /motion-api/web-publish/game/g1');
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining(shareUrl));
  expect(popover.textContent).toContain(shareUrl);
  expect(popover.textContent).toContain('Share link copied');
  expect(notifications).toContain('Deployed and copied share link');

  const signInReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'sign_in');
  expect(signInReport?.properties).toMatchObject({ outcome: 'success', account_state: 'signed_in', is_guest: false });
  const publishReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'publish');
  expect(publishReport?.properties).toMatchObject({ outcome: 'success', account_state: 'signed_in', is_guest: false });
});

it.each([true, false])('describes Motion sharing as a video preview (signed in: %s)', async signedIn => {
  const accountState = signedIn ? 'signed-in' : 'signed-out';
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({ state: accountState, user: signedIn ? { id: 'u1' } : undefined });
    }
    if (url.includes('/motion-api/web-publish/motion/reel')) {
      return jsonResponse({
        targetKind: 'motion', targetId: 'reel', title: 'Product Reel',
        accountSignedIn: signedIn, accountState, freshness: 'unknown',
        fileCount: 3, totalBytes: 512, publications: [], deployments: [], active: null,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="motion" targetId="reel" title="Product Reel" />
      </I18nProvider>,
    );
  });
  await act(async () => container!.querySelector<HTMLButtonElement>('.om-web-publish-trigger')!.click());
  await flushUi();

  const popover = document.querySelector('.om-web-publish-popover');
  expect(popover?.textContent).toContain(signedIn
    ? 'Anyone with the link can watch the video preview in a browser.'
    : 'Sign in to OpenDesign to publish the video preview and get a share link.');
  if (signedIn) expect(popover?.textContent).toContain('Publish preview & copy link');
});

it('renders Link access switch, Update live link when outdated, new_link rotation when stopped, and compact trigger', async () => {
  const shareUrl = 'https://open-design.app/artifact/des_2/22222222-2222-4222-8222-222222222222';
  const rotatedUrl = 'https://open-design.app/artifact/des_2/33333333-3333-4333-8333-333333333333';
  let linkStatus: 'published' | 'stopped' = 'published';
  let currentUrl = shareUrl;
  const deployModes: string[] = [];

  const makeRecord = (status: 'published' | 'stopped', url: string, fp = 'fp-old') => ({
    schemaVersion: 1 as const,
    targetKind: 'design' as const,
    targetId: 'des_2',
    cloudProjectId: 'des_2',
    projectId: 'des_2',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Drift Two',
    workspaceId: 'ws_2',
    workspaceName: 'Pro Space',
    ownerMemberId: 'm_2',
    resourceId: 'res_2',
    sourceFileId: 'sf_2',
    sourceKey: 'sk_2',
    slug: url.split('/').pop()!,
    version: 2,
    versionId: 'v2',
    status,
    url,
    publishedAt: 1700000001000,
    updatedAt: 1700000001000,
    fileCount: 4,
    totalBytes: 4096,
    bundledAssetCount: 2,
    contentFingerprint: fp,
    sourceRevision: 'rev-2',
  });

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u2', email: 'pro@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.includes('/motion-api/web-publish/design/des_2') && method === 'GET') {
      const pub = makeRecord(linkStatus, currentUrl);
      return jsonResponse({
        targetKind: 'design',
        targetId: 'des_2',
        projectId: 'des_2',
        title: 'Drift Two',
        accountSignedIn: true,
        accountState: 'signed-in',
        accountEmail: 'pro@example.com',
        freshness: 'outdated',
        fileCount: 4,
        totalBytes: 4096,
        bundledAssetCount: 2,
        entryPath: 'index.html',
        publications: [pub],
        deployments: [pub],
        active: pub,
      });
    }
    if (url.endsWith('/motion-api/web-publish/design/des_2') && method === 'DELETE') {
      linkStatus = 'stopped';
      const pub = makeRecord('stopped', currentUrl);
      return jsonResponse({ publication: pub, deployment: pub });
    }
    if (url.endsWith('/motion-api/web-publish/design/des_2') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { deployMode?: string };
      if (body.deployMode) deployModes.push(body.deployMode);
      linkStatus = 'published';
      if (body.deployMode === 'new_link') currentUrl = rotatedUrl;
      const pub = makeRecord('published', currentUrl, 'fp-new');
      return jsonResponse({ publication: pub, deployment: pub, url: currentUrl, updated: true });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }));

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover compact targetKind="design" targetId="des_2" title="Drift Two" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger--compact') as HTMLButtonElement;
  expect(trigger).toBeTruthy();

  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  expect(popover).toBeTruthy();
  const toggle = popover.querySelector('[role="switch"]') as HTMLButtonElement;
  expect(toggle).toBeTruthy();
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(popover.textContent).toContain('Changes pending');
  expect(popover.textContent).toContain(shareUrl);
  expect(popover.textContent).toContain('Update live link');
  expect(popover.textContent).toContain('4 files · +2');

  // Turn Link access OFF -> stop share link (DELETE).
  await act(async () => {
    toggle.click();
  });
  await flushUi();

  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(popover.textContent).toContain('The link is disabled');
  const newLinkBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Publish new link'),
  ) as HTMLButtonElement;
  expect(newLinkBtn).toBeTruthy();

  // Rotate to a brand new link via deployMode="new_link".
  await act(async () => {
    newLinkBtn.click();
  });
  await flushUi();

  expect(deployModes).toContain('new_link');
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(popover.textContent).toContain(rotatedUrl);
  expect(popover.textContent).toContain('Up to date');
});

it('shows an actionable error instead of raw Failed to fetch when the local service is unreachable', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/motion-api/settings/account')) {
        return jsonResponse({ state: 'signed-in', consoleUrl: 'https://open-design.app' });
      }
      if (url.includes('/motion-api/web-publish/')) {
        throw new TypeError('Failed to fetch');
      }
      return jsonResponse({});
    }),
  );

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover compact targetKind="game" targetId="knit-yarn-unravel" title="Knit Yarn Unravel" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger--compact') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const alert = popover.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain(
    'Could not reach the local OpenMotion service. Make sure the server is running and refresh the page.',
  );
  expect(alert?.textContent).not.toBe('Failed to fetch');
});

it('displays pack optimization summary badge when game bundle reduces file count and size', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/motion-api/settings/account')) {
        return jsonResponse({
          state: 'signed-in',
          user: { id: 'u3', email: 'maker@example.com' },
          consoleUrl: 'https://open-design.app',
        });
      }
      if (url.includes('/motion-api/web-publish/')) {
        return jsonResponse({
          targetKind: 'game',
          targetId: 'idle-big-boss',
          projectId: 'idle-big-boss',
          title: 'Idle Big Boss',
          accountSignedIn: true,
          accountState: 'signed-in',
          accountEmail: 'maker@example.com',
          freshness: 'unknown',
          fileCount: 24,
          totalBytes: 15_600_000,
          bundledAssetCount: 0,
          optimization: {
            originalFileCount: 1084,
            optimizedFileCount: 24,
            originalBytes: 20_600_000,
            optimizedBytes: 15_600_000,
            savedBytes: 5_000_000,
            packCount: 14,
            packedAssetCount: 1068,
            deduplicatedCount: 12,
            treeShakenModules: 0,
            minifiedFiles: 400,
            optimizedMediaCount: 8,
          },
          publications: [],
          deployments: [],
          active: null,
        });
      }
      return jsonResponse({});
    }),
  );

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="idle-big-boss" title="Idle Big Boss" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const optSummary = popover.querySelector('.om-web-publish-opt-summary');
  expect(optSummary?.textContent).toContain('Optimized · 1,084 → 24 files');
  expect(optSummary?.textContent).toContain('Saved 4.8 MB');
  expect(popover.textContent).toContain('24 files');
});

it('does not claim clipboard success when async post-publish copy is rejected, shows confirmation state with manual copy and Share on X, and reports real copy outcome', async () => {
  const shareUrl = 'https://open-design.app/artifact/11111111-1111-5111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?kind=game&product=opengame&od_entry_source=opengame_share_play';
  let published = false;

  const makePub = () => ({
    schemaVersion: 1 as const,
    targetKind: 'game' as const,
    targetId: 'g-clip',
    cloudProjectId: '11111111-1111-5111-8111-111111111111',
    projectId: 'g-clip',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Neon Dash',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    version: 1,
    versionId: 'v1',
    status: 'published' as const,
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 2,
    totalBytes: 1024,
    bundledAssetCount: 0,
    contentFingerprint: 'fp-clip',
    sourceRevision: '1',
  });

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u1', email: 'maker@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.includes('/motion-api/web-publish/game/g-clip') && method === 'GET') {
      const active = published ? makePub() : null;
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-clip',
        projectId: 'g-clip',
        title: 'Neon Dash',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: published ? 'fresh' : 'unknown',
        fileCount: 2,
        totalBytes: 1024,
        bundledAssetCount: 0,
        entryPath: 'index.html',
        publications: active ? [active] : [],
        deployments: active ? [active] : [],
        active,
      });
    }
    if (url.endsWith('/motion-api/web-publish/game/g-clip') && method === 'POST') {
      published = true;
      const pub = makePub();
      return jsonResponse({ publication: pub, deployment: pub, url: shareUrl, updated: false });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }));

  // First call (auto-copy after async publish) fails with NotAllowedError; second call (real click) succeeds.
  const writeText = vi.fn()
    .mockRejectedValueOnce(new DOMException('Write permission denied.', 'NotAllowedError'))
    .mockResolvedValueOnce(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  const notifications: Array<{ message: string; variant?: 'info' | 'error' }> = [];
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover
          targetKind="game"
          targetId="g-clip"
          title="Neon Dash"
          onNotify={(message, variant) => notifications.push({ message, variant })}
        />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const deployBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Deploy & copy link'),
  ) as HTMLButtonElement;
  expect(deployBtn).toBeTruthy();

  await act(async () => {
    deployBtn.click();
  });
  await flushUi();

  // Must NOT fire false-success "Deployed and copied share link" toast when clipboard write failed.
  expect(notifications.map(n => n.message)).not.toContain('Deployed and copied share link');
  expect(notifications.map(n => n.message)).toContain('Published — click Copy share link');

  // Telemetry must accurately report copied: false on publish when clipboard rejected.
  const publishReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'publish');
  expect(publishReport).toBeTruthy();
  expect(publishReport?.properties.outcome).toBe('success');
  expect(publishReport?.properties.copied).toBe(false);

  // Confirmation banner explicitly guides the user to copy; primary button shows Copy share link (not copied).
  const confirmBanner = popover.querySelector('.om-web-publish-confirm') as HTMLElement;
  expect(confirmBanner).toBeTruthy();
  expect(confirmBanner.getAttribute('data-state')).toBe('ready_to_copy');
  expect(confirmBanner.textContent).toContain('Published! Click below to copy your share link.');

  const copyBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Copy share link'),
  ) as HTMLButtonElement;
  expect(copyBtn).toBeTruthy();
  expect(copyBtn.hasAttribute('data-primary')).toBe(true);
  expect(popover.textContent).not.toContain('Share link copied');

  // Share on X link is present with prefilled playable URL and #OpenGame hashtag, and stays borderless (no .om-button).
  const shareOnXLink = popover.querySelector('a.om-web-publish-x-link') as HTMLAnchorElement;
  expect(shareOnXLink).toBeTruthy();
  expect(shareOnXLink.classList.contains('om-button')).toBe(false);
  expect(shareOnXLink.textContent).toContain('Share on X');
  const xIntent = new URL(shareOnXLink.href);
  expect(xIntent.origin + xIntent.pathname).toBe('https://x.com/intent/tweet');
  expect(xIntent.searchParams.get('url')).toBe(shareUrl);
  expect(xIntent.searchParams.get('text')).toContain('#OpenGame');
  expect(xIntent.searchParams.get('text')).toContain('Neon Dash');

  // Real click on primary Copy share link button invokes clipboard API and reports copied: true.
  await act(async () => {
    copyBtn.click();
  });
  await flushUi();

  expect(writeText).toHaveBeenCalledTimes(2);
  expect(writeText).toHaveBeenNthCalledWith(2, expect.stringContaining(shareUrl));
  expect(copyBtn.textContent).toContain('Share link copied');
  expect(confirmBanner.getAttribute('data-state')).toBe('copied');
  expect(notifications.map(n => n.message)).toContain('Share link copied');

  const copyReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'copy_link');
  expect(copyReport).toBeTruthy();
  expect(copyReport?.properties.outcome).toBe('success');
  expect(copyReport?.properties.copied).toBe(true);
});

it('reports copy_link failure with copied: false and error toast when manual clipboard write fails', async () => {
  const shareUrl = 'https://open-design.app/artifact/p1/s1?kind=game&product=opengame&od_entry_source=opengame_share_play';
  const pub = {
    schemaVersion: 1 as const,
    targetKind: 'game' as const,
    targetId: 'g-fail-copy',
    cloudProjectId: 'p1',
    projectId: 'g-fail-copy',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Blocked Clip',
    workspaceId: 'ws_1',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 's1',
    version: 1,
    versionId: 'v1',
    status: 'published' as const,
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 1,
    totalBytes: 512,
    contentFingerprint: 'fp-1',
    sourceRevision: '1',
  };

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({ state: 'signed-in', user: { id: 'u1', email: 'maker@example.com' }, consoleUrl: 'https://open-design.app' });
    }
    if (url.includes('/motion-api/web-publish/game/g-fail-copy')) {
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-fail-copy',
        projectId: 'g-fail-copy',
        title: 'Blocked Clip',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 1,
        totalBytes: 512,
        publications: [pub],
        deployments: [pub],
        active: pub,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')) },
  });

  const notifications: Array<{ message: string; variant?: 'info' | 'error' }> = [];
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover
          targetKind="game"
          targetId="g-fail-copy"
          title="Blocked Clip"
          onNotify={(message, variant) => notifications.push({ message, variant })}
        />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const copyBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Copy share link'),
  ) as HTMLButtonElement;
  expect(copyBtn).toBeTruthy();

  await act(async () => {
    copyBtn.click();
  });
  await flushUi();

  expect(copyBtn.textContent).not.toContain('Share link copied');
  expect(notifications).toContainEqual({ message: 'Could not copy share link', variant: 'error' });

  const copyReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'copy_link');
  expect(copyReport?.properties.outcome).toBe('failure');
  expect(copyReport?.properties.copied).toBe(false);

  // Verify Share on X helper builds valid intent URL even without a title.
  const fallbackX = new URL(buildShareOnXUrl(shareUrl, { targetKind: 'game' }));
  expect(fallbackX.searchParams.get('url')).toBe(shareUrl);
  expect(fallbackX.searchParams.get('text')).toContain('#OpenGame');
});

it('displays cached share stats and performs stale-while-revalidate remote refresh once on open', async () => {
  const shareUrl = 'https://open-design.app/artifact/33333333-3333-5333-8333-333333333333/cccccccc-cccc-4ccc-8ccc-cccccccccccc?kind=game';
  const basePub = {
    schemaVersion: 1,
    targetKind: 'game',
    targetId: 'g-stats',
    cloudProjectId: '33333333-3333-5333-8333-333333333333',
    projectId: 'g-stats',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Sky Runner',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    version: 2,
    versionId: 'v2',
    status: 'published',
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 2,
    totalBytes: 1024,
    contentFingerprint: 'fp-stats',
    sourceRevision: '2',
  };
  let remoteRefreshCalls = 0;

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u1', email: 'maker@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.includes('/motion-api/web-publish/game/g-stats')) {
      const isRefresh = url.includes('refresh=1');
      if (isRefresh) remoteRefreshCalls += 1;
      const pub = isRefresh
        ? {
            ...basePub,
            stats: {
              plays: 128,
              uniquePlayers: 42,
              last7dPlays: 65,
              last7dUniquePlayers: 24,
              avgDurationSec: 135,
              mobileRatio: 0.68,
              errorCount: 2,
              lastPlayedAt: 1764484800000,
              updatedAt: 1764485100000,
            },
            statsFetchedAt: Date.now(),
          }
        : basePub;
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-stats',
        projectId: 'g-stats',
        title: 'Sky Runner',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        publications: [pub],
        deployments: [pub],
        active: pub,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="g-stats" title="Sky Runner" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi(10);

  expect(remoteRefreshCalls).toBe(1);
  const statsStrip = document.body.querySelector('[data-testid="web-publish-stats"]') as HTMLElement;
  expect(statsStrip).toBeTruthy();
  expect(statsStrip.textContent).toContain('42 players · 128 plays');
  expect(statsStrip.textContent).toContain('avg 2m 15s');
  const errBadge = document.body.querySelector('[data-testid="web-publish-stats-errors"]') as HTMLElement;
  expect(errBadge).toBeTruthy();
  expect(errBadge.textContent).toContain('2 errors');
  const triggerCount = container!.querySelector('[data-testid="web-publish-trigger-count"]') as HTMLElement;
  expect(triggerCount).toBeTruthy();
  expect(triggerCount.textContent).toContain('128');
});

it.each([
  { targetKind: 'game', plays: 0 },
  { targetKind: 'motion', plays: 0 },
  { targetKind: 'motion', plays: 3 },
] as const)('shows the play stats empty state only for game links ($targetKind, $plays plays)', async ({ targetKind, plays }) => {
  const shareUrl = 'https://open-design.app/artifact/44444444-4444-5444-8444-444444444444/dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const zeroPub = {
    schemaVersion: 1,
    targetKind,
    targetId: 'g-zero',
    cloudProjectId: '44444444-4444-5444-8444-444444444444',
    projectId: 'g-zero',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Fresh Arena',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    version: 1,
    versionId: 'v1',
    status: 'published',
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 2,
    totalBytes: 1024,
    contentFingerprint: 'fp-zero',
    sourceRevision: '1',
    stats: {
      plays,
      uniquePlayers: 0,
      last7dPlays: 0,
      last7dUniquePlayers: 0,
      avgDurationSec: null,
      mobileRatio: null,
      errorCount: 0,
      lastPlayedAt: null,
      updatedAt: null,
    },
    statsFetchedAt: Date.now(),
  };

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({ state: 'signed-in', user: { id: 'u1', email: 'maker@example.com' }, consoleUrl: 'https://open-design.app' });
    }
    if (url.includes(`/motion-api/web-publish/${targetKind}/g-zero`)) {
      return jsonResponse({
        targetKind,
        targetId: 'g-zero',
        projectId: 'g-zero',
        title: 'Fresh Arena',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        publications: [zeroPub],
        deployments: [zeroPub],
        active: zeroPub,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind={targetKind} targetId="g-zero" title="Fresh Arena" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.querySelector('.om-web-publish-popover');
  expect(popover?.textContent).toContain('Copy share link');
  expect(popover?.textContent?.includes('Share your link to invite players')).toBe(targetKind === 'game');
  expect(popover?.querySelector('[data-testid="web-publish-stats"]')).toBeNull();
  expect(trigger.querySelector('[data-testid="web-publish-trigger-count"]')).toBeNull();
});

it('shows the share-invitation strip when stats are missing and surfaces manual refresh failure while preserving cached stats', async () => {
  const shareUrl = 'https://open-design.app/artifact/55555555-5555-5555-8555-555555555555/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee?kind=game';
  const missingStatsPub = {
    schemaVersion: 1,
    targetKind: 'game',
    targetId: 'g-unavail',
    cloudProjectId: '55555555-5555-5555-8555-555555555555',
    projectId: 'g-unavail',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'No Stats Link',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    version: 1,
    versionId: 'v1',
    status: 'published',
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 2,
    totalBytes: 1024,
    contentFingerprint: 'fp-unavail',
    sourceRevision: '1',
  };

  const onNotify = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({ state: 'signed-in', user: { id: 'u1', email: 'maker@example.com' }, consoleUrl: 'https://open-design.app' });
    }
    if (url.includes('/motion-api/web-publish/game/g-unavail')) {
      const isRefresh = url.includes('refresh=1');
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-unavail',
        projectId: 'g-unavail',
        title: 'No Stats Link',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        publications: [missingStatsPub],
        deployments: [missingStatsPub],
        active: missingStatsPub,
        ...(isRefresh ? { refreshFailed: true, refreshError: 'upstream timeout' } : {}),
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="g-unavail" title="No Stats Link" onNotify={onNotify} />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi(10);

  const emptyHook = document.body.querySelector('[data-testid="web-publish-stats-empty"]') as HTMLElement;
  expect(emptyHook).toBeTruthy();
  expect(emptyHook.textContent).toContain('Share your link to invite players');

  const refreshBtn = document.body.querySelector('button[aria-label="Refresh status"]') as HTMLButtonElement;
  await act(async () => {
    refreshBtn.click();
  });
  await flushUi(6);

  expect(document.body.querySelector('.om-web-publish-error')).toBeNull();
  expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('Could not refresh play stats'), 'error');
});

it('normalizes web_publish_result account attribution consistently and falls back to status state in lazy popovers', async () => {
  expect(publishAccountAttribution('signed-in')).toEqual({ account_state: 'signed_in', is_guest: false });
  expect(publishAccountAttribution('signed-out')).toEqual({ account_state: 'signed_out', is_guest: true });
  expect(publishAccountAttribution('authorizing')).toEqual({ account_state: 'authorizing', is_guest: false });
  expect(publishAccountAttribution('reauth-required')).toEqual({ account_state: 'reauth_required', is_guest: true });
  expect(publishAccountAttribution('unavailable')).toEqual({ account_state: 'unknown' });
  expect(publishAccountAttribution(undefined)).toEqual({ account_state: 'unknown' });

  const shareUrl = 'https://open-design.app/artifact/66666666-6666-5666-8666-666666666666/ffffffff-ffff-4fff-8fff-ffffffffffff?kind=game';
  const activePub = {
    schemaVersion: 1,
    targetKind: 'game',
    targetId: 'g-lazy',
    cloudProjectId: '66666666-6666-5666-8666-666666666666',
    projectId: 'g-lazy',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Lazy Popover Game',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    version: 1,
    versionId: 'v1',
    status: 'published',
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    statsFetchedAt: Date.now(),
    fileCount: 2,
    totalBytes: 1024,
    contentFingerprint: 'fp-lazy',
    sourceRevision: '1',
  };

  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      // Simulate account summary still in flight while publish status has already resolved.
      return new Promise<Response>(() => {});
    }
    if (url.includes('/motion-api/web-publish/game/g-lazy')) {
      return Promise.resolve(jsonResponse({
        targetKind: 'game',
        targetId: 'g-lazy',
        projectId: 'g-lazy',
        title: 'Lazy Popover Game',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        publications: [activePub],
        deployments: [activePub],
        active: activePub,
      }));
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="g-lazy" title="Lazy Popover Game" lazy />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi(8);

  const copyBtn = Array.from(document.body.querySelectorAll('.om-web-publish-popover button')).find(b =>
    b.textContent?.includes('Copy share link'),
  ) as HTMLButtonElement;
  expect(copyBtn).toBeTruthy();

  await act(async () => {
    copyBtn.click();
  });
  await flushUi();

  const copyReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'copy_link');
  expect(copyReport?.properties).toMatchObject({ outcome: 'success', copied: true, account_state: 'signed_in', is_guest: false });
});
