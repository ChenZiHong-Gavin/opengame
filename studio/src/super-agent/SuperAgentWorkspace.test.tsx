// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { onTestFinished, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import type { SuperAgentArtifact, SuperAgentChat, SuperAgentChatSummary, SuperAgentResourceCatalog } from '../../../shared/super-agent';
import { gamePreviewUrl } from '../motion/game/gamePreviewUrl';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { ensureLocaleLoaded, translate } from '../i18n/messages';
import { AppSidebar } from '../motion/AppSidebar';
import { communityGames } from '../motion/game/gameCatalog';
import { WorkspaceChromeContext } from '../motion/WorkspaceChromeContext';
import { SUPER_AGENT_API, summarizeSuperAgentChat } from '../../../shared/super-agent';
import { buildSuperAgentHandoff } from '../../../shared/capability-hub';
import { queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { clampSuperAgentViewerWidth, stackedArtifactViewerHeight, SuperAgentWorkspace } from './SuperAgentWorkspace';
import { ExecutionTimeline, formatElapsedDuration, SuperAgentLiveProgressDock } from './ExecutionTimeline';
import { SimpleMarkdown } from './SimpleMarkdown';
import { DEFAULT_MODE_COMPOSER_OPTIONS, getModeComposerPlaceholder } from './ModeComposerControls';
import { SUPER_AGENT_MODES } from './ModeResourceShowcase';
import { ConversationStream } from './ConversationStream';
import { ArtifactBrowserPane } from './ArtifactBrowserPane';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublish/gamePublishStore';
import { clearSuperAgentCache, peekCachedSuperAgentChat } from './superAgentClient';
import { designClient } from '../design/designClient';
import { setClientCacheOverrideForTest } from '../utils/clientCacheMode';
import { setFollowUpBehavior } from '../utils/superAgentPreferences';
import { resetAccountHandoffSessions } from './useAccountHandoff';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../motion/WebBrowser', async () => {
  const React = await import('react');
  const WebBrowser = React.forwardRef(function MockWebBrowser(
    { url, endpoint, onState }: { url: string; endpoint?: string; onState?: (state: any) => void },
    ref: React.ForwardedRef<any>,
  ) {
    const imgRef = React.useRef<HTMLImageElement>(null);
    React.useEffect(() => {
      onState?.({
        url,
        title: 'Local App',
        canGoBack: true,
        canGoForward: false,
        loading: false,
        colorScheme: 'auto',
        zoom: 1,
        consoleCount: 0,
        errorCount: 0,
      });
    }, [url]);
    React.useImperativeHandle(ref, () => ({
      command: async (action: string, value?: unknown) => ({
        url,
        title: 'Local App',
        canGoBack: true,
        canGoForward: false,
        loading: false,
        colorScheme: action === 'set-color-scheme' ? value : 'auto',
        zoom: action === 'set-zoom' && typeof value === 'number' ? value : 1,
        consoleCount: 0,
        errorCount: 0,
      }),
      inspectAt: async () => ({
        element: {
          tagName: 'button',
          selector: '#hero-btn',
          label: 'Launch',
          htmlPreview: '<button id="hero-btn">Launch</button>',
          styles: { display: 'inline-flex', backgroundColor: 'rgb(0, 0, 0)' },
          rect: { x: 40, y: 50, width: 120, height: 40 },
          viewport: { width: 1280, height: 800 },
          pageUrl: url,
          componentName: 'HeroButton',
          sourceFile: 'src/HeroButton.tsx',
          sourceLine: 24,
        },
        viewport: { width: 1280, height: 800 },
        pageUrl: url,
        pageTitle: 'Local App',
      }),
      screenshot: async () => ({
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        mimeType: 'image/png',
        width: 1280,
        height: 800,
        pageUrl: url,
        pageTitle: 'Local App',
      }),
      getViewport: () => ({ width: 1280, height: 800 }),
      getRenderedImage: () => imgRef.current,
      clearConsole: async () => undefined,
    }));
    return (
      <div data-testid="mock-web-browser" data-endpoint={endpoint ?? ''}>
        <img ref={imgRef} alt={url} />
        {url}
      </div>
    );
  });
  return { WebBrowser };
});

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  closed = false;
  onerror: (() => void) | null = null;
  listeners = new Map<string, ((ev: MessageEvent) => void)[]>();
  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (ev: MessageEvent) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  close() {
    this.closed = true;
  }
}

const CHAT_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

const sampleResources: SuperAgentResourceCatalog = {
  counts: {
    assets: 2,
    brandKits: 1,
    officialBrandKits: 152,
    motionTemplates: 10,
    designTemplates: 20,
    skills: 5,
    designSkills: 4,
    designProjects: 1,
    motionProjects: 1,
    mediaProvidersAvailable: 1,
  },
  generatedAt: Date.now(),
  items: [
    {
      id: 'dproj-1',
      kind: 'design-project',
      title: 'Neon Arcade',
      subtitle: 'prototype',
      scenario: 'prototype',
      previewUrl: '/motion-api/design/raw/dproj-1/index.html',
    },
    {
      id: 'asset-img-1',
      kind: 'asset',
      title: 'Hero Backdrop',
      subtitle: 'image',
      modality: 'image',
      versionId: 'v1',
      previewUrl: '/motion-api/assets/asset-img-1/versions/v1/media',
    },
    {
      id: 'catalog:vercel',
      kind: 'brand-kit',
      title: 'Vercel',
      subtitle: 'Developer Tools · Official Brand Kit',
      swatches: ['#000000', '#ffffff'],
    },
  ],
};

const sampleChat: SuperAgentChat = {
  id: CHAT_ID,
  title: 'Neon Arcade Build',
  engine: 'codex',
  model: 'gpt-5',
  permissionMode: 'on-request',
  createdAt: 1000,
  updatedAt: 2000,
  state: 'waiting',
  messages: [
    {
      id: 'm1',
      role: 'user',
      text: 'Build me a playable neon game',
      createdAt: 1001,
      attachments: [sampleResources.items[2]],
    },
    {
      id: 'm2',
      role: 'tool',
      text: 'openmotion_design_project: Neon Arcade',
      createdAt: 1002,
      toolEvent: {
        callId: 'c1',
        tool: 'openmotion_design_project',
        label: 'Created HTML design project',
        status: 'completed',
        summary: 'Neon Arcade',
        artifactId: 'design:dproj-1',
        startedAt: 1002,
        finishedAt: 1003,
      },
    },
    {
      id: 'm3',
      role: 'assistant',
      text: 'Created **Neon Arcade** for you.',
      createdAt: 1004,
    },
  ],
  artifacts: [
    {
      id: 'design:dproj-1',
      kind: 'design-project',
      title: 'Neon Arcade',
      subtitle: 'prototype',
      projectId: 'dproj-1',
      scenario: 'prototype',
      entry: 'index.html',
      revision: 'rev-1',
      url: '/motion-api/design/raw/dproj-1/index.html?rev=rev-1',
      createdAt: 1003,
      updatedAt: 1003,
    },
    {
      id: 'asset:asset-img-1:v1',
      kind: 'asset-image',
      title: 'Hero Backdrop',
      subtitle: 'image',
      assetId: 'asset-img-1',
      versionId: 'v1',
      url: '/motion-api/assets/asset-img-1/versions/v1/media',
      downloadUrl: '/motion-api/assets/asset-img-1/versions/v1/media?download=1',
      createdAt: 1005,
      updatedAt: 1005,
    },
  ],
  activeArtifactId: 'design:dproj-1',
  approvals: [
    {
      id: 'appr-1',
      kind: 'generation',
      title: 'Generate media asset',
      detail: '{"prompt":"neon spaceship"}',
    },
  ],
};

let container: HTMLDivElement;
let root: Root;
let originalFetch: typeof fetch;
let originalEventSource: typeof EventSource | undefined;

beforeEach(() => {
  resetAccountHandoffSessions();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  originalFetch = globalThis.fetch;
  originalEventSource = globalThis.EventSource;
  MockEventSource.instances = [];
  (globalThis as any).EventSource = MockEventSource;

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['low', 'medium', 'high'] }],
          },
        ],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url === `${SUPER_AGENT_API}/chats`) {
      const summaries: SuperAgentChatSummary[] = [
        {
          id: CHAT_ID,
          title: sampleChat.title,
          engine: 'codex',
          state: sampleChat.state,
          artifactCount: sampleChat.artifacts.length,
          messageCount: 2,
          updatedAt: sampleChat.updatedAt,
          createdAt: sampleChat.createdAt,
        },
      ];
      return json({ conversations: summaries });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: sampleChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'PATCH') {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      return json({ conversation: { ...sampleChat, ...body } });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}/approve` && init?.method === 'POST') {
      const next: SuperAgentChat = { ...sampleChat, state: 'running', approvals: [] };
      return json({ conversation: next });
    }
    if (url === '/motion-api/design/projects/dproj-1') {
      return json({
        project: {
          id: 'dproj-1',
          title: 'Neon Arcade',
          scenario: 'prototype',
          entry: 'index.html',
          designSystemId: null,
          templateId: null,
          source: 'blank',
          createdAt: 1000,
          updatedAt: 2000,
          trashedAt: null,
          revision: 'rev-1',
          versionId: null,
          versionLabel: null,
          files: [{ path: 'index.html', size: 120, sha256: 'abc', kind: 'html' }],
          path: '/tmp/dproj-1',
          previewUrl: '/motion-api/design/raw/dproj-1/index.html',
          editorUrl: '/?page=design',
          openComments: 0,
        },
      });
    }
    if (url === '/motion-api/design/projects/dproj-1/files/index.html') {
      return json({ path: 'index.html', content: '<!doctype html><canvas id="game"></canvas>', revision: 'rev-1', size: 42, nextOffset: null });
    }
    return json({});
  }) as any;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('motion.super-agent.read-result.')) localStorage.removeItem(key);
  }
  globalThis.fetch = originalFetch;
  (globalThis as any).EventSource = originalEventSource;
  vi.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 10));
  });
}

it('keeps each MP4 source playable when switching directly between export tabs', async () => {
  const artifacts: SuperAgentChat['artifacts'] = ['first', 'second', 'third'].map(jobId => ({
    id: `export:${jobId}`,
    kind: 'motion-export',
    title: 'Motion · MP4',
    jobId,
    downloadUrl: `/api/exports/${jobId}/file`,
    createdAt: 1000,
    updatedAt: 1000,
  }));
  const noop = () => {};
  function Viewer() {
    const [activeTabId, setActiveTabId] = useState(artifacts[0].id);
    return <ArtifactBrowserPane
      chatId={null} artifacts={artifacts} openTabIds={artifacts.map(artifact => artifact.id)}
      activeTabId={activeTabId} expanded={false} workspaceItems={[]}
      onSelectTab={setActiveTabId} onCloseTab={noop} onNewTab={noop} onOpenWebUrl={noop}
      onOpenArtifact={noop} onOpenResource={noop} onToggleExpand={noop} onClosePane={noop}
      onAttachArtifact={noop} onOpenInDesignStudio={noop} onOpenInMotionStudio={noop}
      onOpenInAssets={noop} onOpenInBrandKit={noop}
    />;
  }
  await act(async () => root.render(<I18nProvider initialLocale="en"><Viewer /></I18nProvider>));
  const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  for (const index of [0, 1, 2, 0]) {
    await act(async () => tabs[index].click());
    expect(container.querySelector('video')?.getAttribute('src')).toBe(artifacts[index].downloadUrl);
  }
  const player = container.querySelector('video');
  await act(async () => root.render(null));
  expect(player?.getAttribute('src')).toBeNull();
});

it('shows only the newest completed MP4 per project in the chat and viewer', async () => {
  const chatId = '32b46dfe-acd6-4fa8-84da-21861c8bcdf5';
  const motionExport = (jobId: string, projectId: string, createdAt: number, exportRequestedAt?: number): SuperAgentChat['artifacts'][number] => ({
    id: `export:${jobId}`,
    kind: 'motion-export',
    title: jobId,
    projectId,
    jobId,
    downloadUrl: `/api/exports/${jobId}/file`,
    createdAt,
    updatedAt: createdAt,
    exportRequestedAt,
  });
  const first = motionExport('First review', 'motion-a', 2000);
  const second = motionExport('Second review', 'motion-a', 3000);
  const other = motionExport('Other project', 'motion-b', 4000);
  const latest = motionExport('Final export', 'motion-a', 5000, 4500);
  const late = motionExport('Older job reported late', 'motion-a', 6000, 4200);
  const initial: SuperAgentChat = {
    ...sampleChat, id: chatId, state: 'idle', approvals: [],
    messages: [{ id: 'export-prompt', role: 'user', text: 'Export the video', createdAt: 1000 }],
    artifacts: [first, second, other], activeArtifactId: first.id, updatedAt: 4000,
  };
  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => (
    String(input) === `${SUPER_AGENT_API}/chats/${chatId}`
      ? Response.json({ conversation: initial })
      : baseFetch(input, init)
  ));

  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={chatId} onChatIdChange={vi.fn()}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush();
  const openViewer = container.querySelector<HTMLButtonElement>('[aria-label="Artifact Viewer"]')!;
  await act(async () => openViewer.click());
  const cards = () => [...container.querySelectorAll('.om-sa-deliverable-card[data-kind="motion-export"] strong')]
    .map(item => item.textContent);
  const tabs = () => [...container.querySelectorAll('.om-sa-viewer-tabs [role="tab"]')]
    .map(item => item.textContent);
  const playing = () => container.querySelector('.om-sa-media-stage video')?.getAttribute('src');
  await vi.waitFor(() => expect(playing()).toBe(second.downloadUrl));
  expect(cards()).toEqual(['Second review', 'Other project']);
  expect(tabs()).toEqual(['Second review', 'Other project']);

  const listeners = MockEventSource.instances.at(-1)!.listeners.get('chat')!;
  await act(async () => {
    const next = { ...initial, artifacts: [...initial.artifacts, latest, late], activeArtifactId: late.id, updatedAt: 6000 };
    for (const listener of listeners) listener({ data: JSON.stringify(next) } as MessageEvent);
  });
  await flush();
  expect(cards()).toEqual(['Other project', 'Final export']);
  expect(tabs()).toEqual(['Final export', 'Other project']);
  expect(playing()).toBe(latest.downloadUrl);
});

it('keeps the account card retryable when continuing the conversation is rejected', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  const currentChat: SuperAgentChat = {
    ...sampleChat,
    state: 'idle',
    artifacts: [],
    approvals: [],
    activeArtifactId: undefined,
    messages: [
      { id: 'request-media', role: 'user', text: 'Generate a neon spaceship', createdAt: 1001 },
      {
        id: 'blocked-media', role: 'tool', text: 'Sign in required', createdAt: 1002,
        toolEvent: {
          callId: 'blocked-call', tool: 'openmotion_media', label: 'Generate image', status: 'completed',
          actionCard: { id: 'signin-recovery', kind: 'sign_in', entry: 'agent_media_signed_out', provider: 'account' },
        },
      },
      { id: 'explain-block', role: 'assistant', text: 'Sign in to continue.', createdAt: 1003 },
    ],
  };
  const turnBodies: Array<{ text: string; hiddenInstructions: string; attachments: unknown[]; requestId: string }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) return json({ conversation: currentChat });
    if (url === '/motion-api/settings/account') return json({ state: 'signed-in', plan: 'plus', consoleUrl: '' });
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}/turn` && init?.method === 'POST') {
      turnBodies.push(JSON.parse(String(init.body)));
      return turnBodies.length === 1 ? json({ error: 'Temporary send failure' }, 503) : json({ conversation: currentChat });
    }
    return fallback(input, init);
  });
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active chatId={CHAT_ID} onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  const accountCard = () => container.querySelector('.om-sa-action-card[data-kind="sign_in"]')!;
  const clickCardButton = async (label: string) => {
    const button = Array.from(accountCard().querySelectorAll('button')).find(item => item.textContent === label)!;
    expect(button).toBeTruthy();
    await act(async () => button.click());
    await flush();
  };
  await clickCardButton('Continue');
  expect(accountCard().getAttribute('data-state')).toBe('failed');
  expect(accountCard().textContent).toContain('Could not continue the conversation. Try again.');
  await clickCardButton('Retry');
  expect(accountCard().getAttribute('data-state')).toBe('done');
  expect(turnBodies).toHaveLength(2);
  expect(turnBodies[1].text).toBe('Signed in — please continue.');
  expect(turnBodies[1].hiddenInstructions).toContain('The user just signed in to OpenDesign (plan: plus)');
  // The automatic continuation never carries the composer's unsent draft attachments.
  expect(turnBodies[1].attachments).toEqual([]);
  // A retry replays the same logical continuation, so the gateway can deduplicate it.
  expect(turnBodies[1].requestId).toBe(turnBodies[0].requestId);
});

it('republishes the same target once after signing in from the publish card', async () => {
  clearSuperAgentCache();
  const fallback = globalThis.fetch;
  const currentChat: SuperAgentChat = {
    ...sampleChat,
    state: 'idle',
    artifacts: [],
    approvals: [],
    activeArtifactId: undefined,
    messages: [
      { id: 'request-publish', role: 'user', text: 'Publish my game', createdAt: 1001 },
      {
        id: 'blocked-publish', role: 'tool', text: 'OPENDESIGN_SIGN_IN_REQUIRED', createdAt: 1002,
        toolEvent: {
          callId: 'publish-call', tool: 'openmotion_assets_use', label: 'Publish game', status: 'failed',
          actionCard: { id: 'action:web_publish_sign_in:game:g-1', kind: 'web_publish_sign_in', entry: 'agent_media_signed_out', provider: 'account', targetKind: 'game', targetId: 'g-1' },
        },
      },
      { id: 'explain-publish', role: 'assistant', text: 'Sign in to publish.', createdAt: 1003 },
    ],
  };
  const onOpenProviderSettings = vi.fn();
  const turnBodies: Array<{ text: string; hiddenInstructions: string; attachments: unknown[]; requestId: string }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) return json({ conversation: currentChat });
    // A Free account can publish: the card must not route it through plans.
    if (url === '/motion-api/settings/account') return json({ state: 'signed-in', plan: 'free', consoleUrl: '' });
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}/turn` && init?.method === 'POST') {
      turnBodies.push(JSON.parse(String(init.body)));
      return json({ conversation: currentChat });
    }
    return fallback(input, init);
  });
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active chatId={CHAT_ID} onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
          onOpenProviderSettings={onOpenProviderSettings}
        />
      </I18nProvider>,
    );
  });
  await flush();
  const publishCard = () => container.querySelector('.om-sa-action-card[data-kind="web_publish_sign_in"]')!;
  const button = Array.from(publishCard().querySelectorAll('button')).find(item => item.textContent === 'Publish again')!;
  expect(button).toBeTruthy();
  await act(async () => button.click());
  await flush();
  expect(publishCard().getAttribute('data-state')).toBe('done');
  expect(onOpenProviderSettings).not.toHaveBeenCalled();
  expect(turnBodies).toHaveLength(1);
  expect(turnBodies[0].text).toBe('Signed in — please publish again.');
  expect(turnBodies[0].hiddenInstructions).toContain('Retry the web publish that failed with sign-in required');
  expect(turnBodies[0].hiddenInstructions).toContain('(target: game g-1)');
  expect(turnBodies[0].hiddenInstructions).toContain('Do not regenerate, rebuild or edit the content first');
  expect(turnBodies[0].hiddenInstructions).not.toContain('media generation');
  expect(turnBodies[0].attachments).toEqual([]);
  expect(turnBodies[0].requestId).toMatch(/^sa-resume-/);
});

function getComposerEditor(rootEl: ParentNode = container): HTMLElement {
  return rootEl.querySelector<HTMLElement>('.om-sa-composer .om-sa-composer-editor')!;
}

async function typeInComposer(editor: HTMLElement, text: string, options?: { clear?: boolean }) {
  await act(async () => {
    editor.focus();
    await Promise.resolve();
    if (options?.clear) {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
      await Promise.resolve();
    }
    // Sync happy-dom DOM selection to the end of the last paragraph/text node so Lexical's onInput matches the active node
    const doc = editor.ownerDocument;
    const sel = doc.getSelection();
    if (sel) {
      const walker = doc.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let lastText: Node | null = null;
      let cur = walker.nextNode();
      while (cur) {
        if (!cur.parentElement?.closest('.om-sa-inline-mention')) lastText = cur;
        cur = walker.nextNode();
      }
      const p = editor.querySelector('p:last-of-type') ?? editor;
      const range = doc.createRange();
      if (lastText) {
        const prev = lastText.textContent ?? '';
        lastText.textContent = `${prev}${text}`;
        range.setStart(lastText, prev.length + text.length);
      } else {
        range.setStart(p, p.childNodes.length);
      }
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      doc.dispatchEvent(new Event('selectionchange'));
    }
    editor.dispatchEvent(
      new InputEvent('input', {
        inputType: 'insertText',
        data: text,
        bubbles: true,
      }),
    );
    await Promise.resolve();
  });
}

it('renders Super Agent empty home, opens Resource Picker, and applies selected attachments to the composer', async () => {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  expect(document.body.textContent).toContain('What would you like to create today?');
  expect(container.querySelector('.om-sa-home-hero + .om-sa-starter-grid')).toBeTruthy();
  expect(container.querySelector('.om-sa-stream > .om-sa-stream-head')).toBeTruthy();
  expect(container.querySelector('.om-sa-messages + .om-sa-composer-placement .om-sa-composer-editor')).toBeTruthy();
  expect(container.querySelector('.om-sa-home canvas')).toBeNull();
  expect(container.querySelector('.om-sa-home')?.textContent).not.toContain('My creations');
  expect([...container.querySelectorAll('.om-sa-starter-card strong')].map(node => node.textContent)).toEqual([
    'Anyone can build games that earn.', 'Design Studio', 'Make a video', 'Create slides', 'Explore more',
  ]);

  // No standalone Resources entry button in the stream header
  const standaloneResBtn = [...document.querySelectorAll('.om-sa-stream-head button')].find(
    b => b.getAttribute('aria-label') === 'Resources',
  );
  expect(standaloneResBtn).toBeUndefined();

  // Open resources directly via the composer plus icon and click a resource to attach it straight into the composer
  const plusBtn = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Attach workspace resources',
  ) as HTMLButtonElement;
  expect(plusBtn).toBeTruthy();
  await act(async () => plusBtn.click());
  await flush();

  await vi.waitFor(async () => {
    await flush();
    const row = [...document.querySelectorAll('.om-sa-mention-row')].find(
      b => b.textContent?.includes('Neon Arcade'),
    );
    expect(row).toBeTruthy();
  }, { timeout: 3000 });
  const neonRow = [...document.querySelectorAll('.om-sa-mention-row')].find(
    b => b.textContent?.includes('Neon Arcade'),
  ) as HTMLButtonElement;
  expect(neonRow).toBeTruthy();
  await act(async () => neonRow.click());
  await flush();

  expect(document.querySelector('.om-sa-composer .om-sa-inline-mention')?.textContent).toContain('Neon Arcade');
});

it('keeps background task status in one slot and shows a dot only for an unread result', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const task: SuperAgentChatSummary = {
    id: CHAT_ID,
    title: 'Background task',
    intent: 'game',
    engine: 'codex',
    pinned: true,
    state: 'running',
    artifactCount: 1,
    messageCount: 2,
    lastTurnId: 'turn-1',
    updatedAt: 1000,
    createdAt: 1000,
  };
  const fallbackFetch = globalThis.fetch;
  const getTask = vi.fn(() => new Response(JSON.stringify({
    conversation: {
      ...sampleChat, ...task, artifacts: [], approvals: [],
      requestReceipts: [{ requestId: task.lastTurnId, inputHash: 'test' }],
    },
  })));
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats`) return new Response(JSON.stringify({ conversations: [task] }));
    if (url === `${SUPER_AGENT_API}/chats/${task.id}`) return getTask();
    return fallbackFetch(input, init);
  };

  const onChatIdChange = vi.fn();
  const render = (chatId: string | null, key = 'workspace', active = true) => act(async () => {
    root.render(
      <I18nProvider key={key} initialLocale="en">
        <SuperAgentWorkspace
          active={active}
          chatId={chatId}
          onChatIdChange={onChatIdChange}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });

  try {
    clearSuperAgentCache();
    setClientCacheOverrideForTest(true);
    await render(null);
    const pinnedRow = () => container.querySelector<HTMLButtonElement>('.om-sa-chat-group[aria-label="Pinned"] .om-sa-chat-row-btn')!;
    const row = pinnedRow();
    const status = row.lastElementChild!;
    expect(status.matches('.om-sa-chat-status[data-state="running"]')).toBe(true);
    expect(status.querySelector('[data-remix-icon="loader-4-line"]')).toBeTruthy();
    expect(row.querySelector('.om-sa-chat-dot')).toBeNull();
    expect(row.querySelector('.om-sa-chat-count')).toBeNull();

    task.state = 'waiting';
    task.updatedAt++;
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(status.matches('.om-badge[data-state="waiting"]')).toBe(true);
    expect(status.textContent).toBe('Approval needed');
    expect(peekCachedSuperAgentChat(CHAT_ID)?.state).toBe('waiting');
    expect(status.querySelector('svg')).toBeNull();
    expect(row.querySelector('.om-sa-chat-dot')).toBeNull();

    task.state = 'idle';
    task.updatedAt++;
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(row.lastElementChild).toBe(status);
    expect(status.getAttribute('data-state')).toBe('completed');
    expect(peekCachedSuperAgentChat(CHAT_ID)?.state).toBe('idle');
    expect(status.querySelector('.om-sa-chat-dot')).toBeTruthy();
    expect(status.querySelector('svg')).toBeNull();
    expect(row.querySelector('.om-sa-chat-icon-wrap .om-sa-chat-dot')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(getTask).toHaveBeenCalledTimes(2);
    await render(null, 'workspace', false);
    await render(null);
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeTruthy();
    expect(getTask).toHaveBeenCalledTimes(2);
    clearSuperAgentCache();
    setClientCacheOverrideForTest(null);

    await act(async () => row.click());
    expect(onChatIdChange).toHaveBeenCalledWith(CHAT_ID);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await render(CHAT_ID);
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeTruthy();
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeNull();

    task.title = 'Renamed task';
    task.updatedAt++;
    await render(null, 'reloaded');
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeNull();

    task.lastTurnId = 'turn-2';
    task.updatedAt++;
    await render(null, 'new-result');
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeTruthy();

    task.state = 'failed';
    task.updatedAt++;
    await render(CHAT_ID, 'stopped-result');
    expect(pinnedRow().querySelector('.om-sa-chat-status-badge[data-state="failed"]')?.textContent).toBe('Stopped');
    expect(container.querySelector('.om-sa-head-status-badge')?.textContent).toBe('Stopped');
    expect(pinnedRow().querySelector('.om-sa-chat-dot')).toBeNull();
  } finally {
    clearSuperAgentCache();
    setClientCacheOverrideForTest(null);
    vi.useRealTimers();
  }
});

it('localizes creation mode introductions, prompt ideas, and composer guidance in Chinese', () => {
  const t = (key: string) => translate('zh-CN', key);
  for (const mode of SUPER_AGENT_MODES) {
    const copy = [
      t(mode.label),
      t(mode.title),
      ...(mode.subtitle ? [t(mode.subtitle)] : []),
      getModeComposerPlaceholder(mode, DEFAULT_MODE_COMPOSER_OPTIONS, t),
      ...mode.quickIdeas.flatMap(idea => [t(idea.title), t(idea.prompt)]),
    ];
    for (const label of copy) expect(label).toMatch(/[\u3400-\u9fff]/u);
  }
});

it('shows Chinese image controls and keeps the draft when switching creation modes', async () => {
  const onChangeRequestedMode = vi.fn();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="image"
          onChangeRequestedMode={onChangeRequestedMode}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  expect(container.querySelector('.om-sa-mode-hero-copy h2')?.textContent).toBe('从视觉大片到交互 HTML，一站式设计');
  expect(container.querySelector('[role="tablist"]')?.textContent).toContain('文生图');
  expect(container.querySelector('[role="tablist"]')?.textContent).toContain('多图融合');
  const example = container.querySelector<HTMLButtonElement>('.om-sa-showcase-card')!;
  expect(example.textContent).toContain('GPT Image 2.6 · 图片');
  const composer = getComposerEditor(container);
  expect(composer.getAttribute('data-placeholder')).toBe('描述你想生成的海报、插画、产品视觉图或参考修图需求…');
  await act(async () => example.click());
  expect(composer.textContent).toMatch(/[\u3400-\u9fff]/u);
  // Generic image/design template cards trigger the light sweep only, not the game Remix border glow.
  expect(container.querySelector('.om-sa-template-sweep')).not.toBeNull();
  expect(container.querySelector('[data-testid="composer-remix-glow"]')).toBeNull();

  const group = container.querySelector('.om-sa-mode-composer-group')!;
  const slot = group.querySelector<HTMLElement>('.om-sa-dock-slot')!;
  expect(slot.contains(composer)).toBe(true);
  expect(slot.nextElementSibling?.classList.contains('om-sa-mode-ideas')).toBe(true);
  expect(group.nextElementSibling?.querySelector('h3')?.textContent).toBe('探索模板');
  const scroll = container.querySelector<HTMLElement>('.om-sa-messages')!;
  Object.defineProperty(scroll, 'clientHeight', { value: 600 });
  vi.spyOn(slot, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - scroll.scrollTop, 700, 150));
  async function scrollTo(top: number) {
    await act(async () => {
      scroll.scrollTop = top;
      scroll.dispatchEvent(new Event('scroll'));
    });
  }
  await scrollTo(350);
  expect(slot.dataset.position).toBe('compact');
  expect(composer.closest('[inert]')).toBeTruthy();
  const summary = slot.querySelector<HTMLButtonElement>('.om-sa-dock-summary')!;
  expect(summary.textContent).toBe(composer.textContent);
  expect(slot.querySelector<HTMLButtonElement>(':scope .om-sa-dock-frame > .om-sa-send-btn')?.disabled).toBe(false);
  await act(async () => summary.click());
  expect(slot.dataset.position).toBe('expanded');
  const initialText = composer.textContent;
  const second = container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')[1];
  await act(async () => second.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(slot.dataset.position).toBe('expanded');
  await act(async () => second.click());
  expect(slot.dataset.position).toBe('expanded');
  expect(composer.textContent).not.toBe(initialText);
  expect(getComposerEditor(slot)).toBe(composer);
  await scrollTo(400);
  expect(slot.dataset.position).toBe('compact');
  await scrollTo(0);
  expect(slot.dataset.position).toBe('inline');

  const qualityTrigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
    btn => btn.textContent?.includes('1×'),
  )!;
  await act(async () => qualityTrigger.click());

  const parameters = document.querySelector('.om-sa-mode-popover[role="dialog"]');
  expect(parameters?.textContent).toContain('质量');
  expect(parameters?.textContent).toContain('高');
  expect(parameters?.textContent).toContain('生成数量');
  expect(parameters?.textContent).toContain('高级参数');
  const paramPills = [...(parameters?.querySelectorAll('.om-sa-popover-pill') ?? [])].map(el => el.textContent?.trim());
  for (const count of ['1', '2', '4']) expect(paramPills).toContain(count);

  await act(async () => qualityTrigger.click());
  const draft = composer.textContent;
  // Dedicated studios (Design / Game) hide the redundant cross-studio mode switcher pill.
  expect(container.querySelector('[role="combobox"][aria-label="创作模式"]')).toBeNull();

  // Lightweight Agent modes retain the creation mode switcher (excluding top-bar studios) and preserve drafts.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="motion"
          onChangeRequestedMode={onChangeRequestedMode}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  const modeSelect = container.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="创作模式"]')!;
  expect(modeSelect.textContent).toBe('动态视频');
  await act(async () => modeSelect.click());
  const modes = [...document.querySelectorAll<HTMLElement>('.om-sa-creation-mode-menu [role="option"]')];
  expect(modes.map(option => option.textContent)).toEqual([
    '深度研究', '数据可视化', '编程任务', '动态视频', '音频与音效', '电影镜头',
  ]);
  const audio = modes.find(option => option.textContent === '音频与音效')!;
  await act(async () => audio.click());
  expect(onChangeRequestedMode).toHaveBeenCalledWith('audio');
  expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe('audio');
  expect(modeSelect.textContent).toBe('音频与音效');
  expect(composer.textContent).toBe(draft);
});

it('replaces the draft when using another video template prompt without attaching either template', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith('/motion-api/template-catalog?')) {
      return Response.json({ next: null, items: [
        { id: 'product', title: 'Product reveal', description: 'Reveal the product.', styleDescription: 'Use soft light.', tags: [] },
        { id: 'paper', title: 'Paper collage', description: 'Animate paper cutouts.', tags: [] },
      ] });
    }
    return originalFetch(input, init);
  };
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={null} requestedMode="motion" onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
      </I18nProvider>,
    );
  });
  await flush();
  const draft = getComposerEditor();
  const [first, second] = container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card');
  await act(async () => first.click());
  expect(draft.textContent).toMatch(/Reveal the product\.\s*Use soft light\./);
  for (let click = 0; click < 2; click++) {
    await act(async () => second.click());
    expect(draft.textContent).toBe('Animate paper cutouts.');
    expect(container.querySelector('.om-sa-attachment-chip')).toBeNull();
    expect(container.querySelector('.om-sa-showcase-card[aria-pressed]')).toBeNull();
  }
});

it.each(['motion', 'media'] as const)('keeps the %s dropdown limited to video models and supports editable templates', async requestedMode => {
  const fallbackFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/motion-api/models/capabilities') {
      return new Response(JSON.stringify({ routes: { video: 'fixture-video' }, providers: [] }));
    }
    if (url.startsWith('/motion-api/models?')) {
      return new Response(JSON.stringify({
        models: [
          { id: 'alternate-video', modelId: 'alternate-video', label: 'Alternate Video', provider: 'fixture', modality: 'video', mode: 'text-to-video' },
          { id: 'fixture-video', modelId: 'fixture-video', label: 'Fixture Video', provider: 'fixture', modality: 'video', mode: 'text-to-video' },
        ],
        nextOffset: null,
      }));
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return new Response(JSON.stringify({
        ...sampleResources,
        items: [{ id: 'motion-template', kind: 'motion-template', title: 'Editable timeline' }],
      }));
    }
    return fallbackFetch(input, init);
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode={requestedMode}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const bar = container.querySelector('.om-sa-composer-top-bar')!;
  const engineTrigger = () => bar.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')[0];
  const parameters = () => container.querySelector('.om-sa-mode-param-trigger')?.textContent;

  if (requestedMode === 'motion') {
    expect(bar.querySelectorAll('.om-sa-composer-top-pill')).toHaveLength(1);
    expect(engineTrigger().textContent).toContain('Motion graphics');
    expect(parameters()).toContain('30fps');
    await act(async () => engineTrigger().click());
    await flush();
    const aiVideoPill = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')].find(
      b => b.textContent?.includes('AI Video'),
    )!;
    expect(aiVideoPill).toBeTruthy();
    await act(async () => aiVideoPill.click());
    await flush();
  }

  expect(engineTrigger().textContent).toContain('AI Video');
  const modelTrigger = () => bar.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')[1];
  const label = () => modelTrigger().querySelector('.om-sa-composer-top-pill-label')?.textContent;
  expect(label()).toBe('Fixture Video');
  expect(modelTrigger().hasAttribute('data-active')).toBe(true);
  expect(modelTrigger().querySelector('.om-sa-mode-param-avatar .om-avatar')).toBeTruthy();

  await act(async () => modelTrigger().click());
  const options = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mode-model-row')];
  expect(options.map(option => option.querySelector('strong')?.textContent)).toEqual(['Auto (Recommended)', 'Alternate Video', 'Fixture Video']);
  expect(options[0].getAttribute('aria-selected')).toBe('true');

  await act(async () => options[1].click());
  expect(label()).toBe('Alternate Video');
  expect(bar.textContent).toContain('5s');

  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('Editable timeline'))).toBe(true);
  }, { timeout: 3000 });
  await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes('Editable timeline'))!.click();
  });
  expect(engineTrigger().textContent).toContain('Motion graphics');
  expect(parameters()).toContain('30fps');
});

it('displays active conversation, tool steps, approvals, and multi-tab Artifact Viewer with Preview/Code switching', async () => {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  expect(container.querySelector('.om-sa-stream > .om-sa-messages + .om-sa-composer-placement .om-sa-composer-editor')).toBeTruthy();

  // Artifact Viewer stays closed by default on initial load / refresh and opens manually
  expect(document.querySelector('.om-sa-viewer')).toBeNull();
  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  expect(viewerToggle).toBeTruthy();
  await act(async () => viewerToggle.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-viewer iframe')).toBeTruthy();
  }, { timeout: 5000 });

  const viewer = document.querySelector('.om-sa-viewer')!;
  const iframe = viewer.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toContain('/motion-api/design/raw/dproj-1/index.html');

  // Switch Design Project Artifact to Code view via the compact icon dropdown and verify CodeViewer renders index.html
  const viewModeBtn = viewer.querySelector('.om-sa-view-mode-trigger') as HTMLButtonElement;
  expect(viewModeBtn).toBeTruthy();
  await act(async () => viewModeBtn.click());
  await flush();
  const codeBtn = [...document.querySelectorAll('.om-sa-view-mode-popover button')].find(b => b.textContent?.trim() === 'Code') as HTMLButtonElement;
  expect(codeBtn).toBeTruthy();
  await act(async () => codeBtn.click());
  await flush();
  expect(viewer.textContent).toContain('<canvas id="game"></canvas>');

  // Click second artifact tab (Hero Backdrop image)
  const imgTab = [...viewer.querySelectorAll('[role="tab"]')].find(t => t.textContent?.includes('Hero Backdrop')) as HTMLButtonElement;
  await act(async () => imgTab.click());
  await flush();
  expect(viewer.querySelector('.om-sa-image-checkerboard img')?.getAttribute('src')).toContain('/motion-api/assets/asset-img-1');

  // Approve pending action
  const approveBtn = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Approve') as HTMLButtonElement;
  expect(approveBtn).toBeTruthy();
  await act(async () => approveBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-approval')).toBeNull();
});

it('renders Super Agent inside the top navigation bar beside MCP and activates it on click', async () => {
  const onOpenPage = vi.fn();
  const noop = () => {};
  const chromeValue: any = {
    workspace: { status: 'ready', busy: false, error: '', errorSource: null, activeProjectId: 'p1', projects: [], open: noop, clearError: noop },
    switchingDisabled: false,
    saveState: '',
    registerEditor: noop,
    beforeViewChange: async () => {},
    openLibrary: noop,
    openConnections: noop,
    openModelSettings: noop,
    openProviderSettings: noop,
    openAccountSettings: noop,
    openSubscriptionSettings: noop,
    openHome: noop,
    openAssets: noop,
    assetsOpen: false,
    openSkills: noop,
    skillsOpen: false,
    toggleSidebar: noop,
    sidebarOpen: false,
    navigationCollapsed: false,
    projectNavigation: null,
    settingsOpen: false,
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <WorkspaceChromeContext.Provider value={chromeValue}>
          <AppSidebar
            onCollapse={noop}
            onNewTask={() => onOpenPage('agent')}
            onSelectChat={noop}
            activeChatId={null}
            onSkill={noop}
            settings={null}
            openSettings={noop}
            openAsset={noop}
            onCommunity={noop}
            onChooseStudio={noop}
            currentPage="agent"
            trackingPage="explore"
            onOpenPage={onOpenPage}
            onOpenAgentStart={noop}
            destination={null}
            specialty={null}
            motionActive={false}
            onNavigate={noop}
          />
        </WorkspaceChromeContext.Provider>
      </I18nProvider>,
    );
  });

  expect(document.querySelector('.om-mode-switcher')).toBeNull();
  const sidebar = document.querySelector('aside.om-app-sidebar')!;
  expect(sidebar).toBeTruthy();
  const newTaskBtn = sidebar.querySelector('button.om-app-sidebar-new-task') as HTMLButtonElement;
  expect(newTaskBtn).toBeTruthy();
  expect(newTaskBtn.getAttribute('aria-current')).toBe('page');

  await act(async () => newTaskBtn.click());
  expect(onOpenPage).toHaveBeenCalledWith('agent');
});

it('suspends active viewer iframes when inactive, uses throttled thumb previews in game showcase, and releases web tabs on close', async () => {
  const flush = () => act(async () => { await Promise.resolve(); });
  const webChat: SuperAgentChat = {
    ...sampleChat,
    artifacts: [
      ...sampleChat.artifacts,
      {
        id: 'web:example',
        kind: 'web',
        title: 'Example Web',
        url: 'https://example.com',
        createdAt: 1006,
        updatedAt: 1006,
      },
    ],
  };

  const baseFetch = globalThis.fetch as ReturnType<typeof vi.fn>;
  const deleteCalls: string[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'DELETE' && url.includes('/browser/')) {
      deleteCalls.push(url);
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ conversation: webChat }), { status: 200 });
    }
    return baseFetch(input, init);
  });

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  // Open Artifact Viewer manually, then verify active workspace renders the Design project iframe.
  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  expect(viewerToggle).toBeTruthy();
  await act(async () => viewerToggle.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-viewer iframe')).toBeTruthy();
  }, { timeout: 5000 });

  // Deactivating SuperAgentWorkspace suspends the heavy viewer iframe while preserving tabs.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active={false}
          chatId={CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  expect(document.querySelector('.om-sa-viewer iframe')).toBeNull();
  expect(document.querySelectorAll('.om-sa-viewer [role="tab"]').length).toBeGreaterThanOrEqual(2);

  // Returning to active restores the iframe cleanly and closing the web tab deletes its server session.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  expect(document.querySelector('.om-sa-viewer iframe')).toBeTruthy();

  const webTab = [...document.querySelectorAll('.om-sa-viewer-tab')].find(tab => tab.textContent?.includes('Example Web'));
  expect(webTab).toBeTruthy();
  const closeTabBtn = webTab!.querySelector<HTMLButtonElement>('.om-sa-viewer-tab-close')!;
  await act(async () => closeTabBtn.click());
  await flush();
  expect(deleteCalls.some(url => url.endsWith('/browser/web-example'))).toBe(true);

  // Opening a new conversation & clicking Build a website uses ScaledPreviewThumb (?thumb=1) instead of raw unthrottled iframes.
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return new Response(
        JSON.stringify({
          ...sampleResources,
          items: [
            {
              id: 'proto-landing',
              kind: 'design-template',
              title: 'Interactive Landing',
              subtitle: 'prototype',
              scenario: 'prototype',
              previewUrl: '/motion-api/design/catalog/templates/proto-landing/preview/index.html',
            },
          ],
        }),
        { status: 200 },
      );
    }
    return baseFetch(input, init);
  });

  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const moreBtn = [...document.querySelectorAll('button')].find(
      b => b.textContent?.includes('Explore more'),
    )!;
    await act(async () => moreBtn.click());
    await flush();

    const webBtn = [...document.querySelectorAll('button')].find(
      b => b.textContent?.includes('Build a website'),
    )!;
    await act(async () => webBtn.click());
    await flush();
    await flush();

    const thumb = document.querySelector('.om-sa-showcase-iframe-wrap .om-design-card-thumb');
    expect(thumb).toBeTruthy();
    expect(thumb!.querySelector('iframe')?.getAttribute('src')).toContain('?thumb=1');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('clamps Artifact Viewer width against docked sidebar and center stream across viewport widths', () => {
  // 1280px screen with 240px docked sidebar + 1px resizer leaves 1039px; min center 300px caps viewer at 739px
  expect(clampSuperAgentViewerWidth(950, 1280, 240)).toBe(739);
  expect(clampSuperAgentViewerWidth(560, 1280, 240)).toBe(560);
  expect(clampSuperAgentViewerWidth(200, 1280, 240)).toBe(320);

  // 1000px mid-width screen with drawer sidebar (0 docked width): 72% cap = min(719, 699) = 699
  expect(clampSuperAgentViewerWidth(900, 1000, 0)).toBe(699);

  // Tight split (< 620 available) falls back to 55% proportional split without overflowing
  expect(clampSuperAgentViewerWidth(600, 600, 0)).toBe(329);
  expect(clampSuperAgentViewerWidth(100, 600, 0)).toBe(329);
  expect(clampSuperAgentViewerWidth(400, 420, 0)).toBe(240);
});

it('sizes the stacked Artifact Viewer within the available height', () => {
  expect(stackedArtifactViewerHeight(701, null)).toEqual({ min: 160, max: 480, value: 364 });
  expect(stackedArtifactViewerHeight(701, 20).value).toBe(160);
  expect(stackedArtifactViewerHeight(701, 600).value).toBe(480);
  expect(stackedArtifactViewerHeight(406, 350)).toEqual({ min: 141, max: 185, value: 185 });
  expect(stackedArtifactViewerHeight(301, 210)).toEqual({ min: 105, max: 126, value: 126 });
  expect(stackedArtifactViewerHeight(0, 400)).toEqual({ min: 0, max: 0, value: 0 });
});

it('gives an embedded Motion editor more height while respecting the chat and manual resizing', () => {
  expect(stackedArtifactViewerHeight(701, null, true)).toEqual({ min: 160, max: 480, value: 480 });
  expect(stackedArtifactViewerHeight(681, null, true).value).toBe(460);
  expect(stackedArtifactViewerHeight(701, 300, true).value).toBe(300);
});

it('renders ExecutionTimeline live status, grouped Work Log with diffs/commands, deliverables, and enhanced SimpleMarkdown', async () => {
  const onCopyText = vi.fn();
  const onOpenArtifactId = vi.fn();
  const onOpenWebUrl = vi.fn();

  const timelineChat: SuperAgentChat = {
    id: CHAT_ID,
    title: 'Timeline Demo',
    engine: 'antigravity',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 5000,
    state: 'idle',
    lastTurnDurationMs: 3200,
    lastTurnUsage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    artifacts: [
      {
        id: 'design:d-99',
        kind: 'design-project',
        title: 'Landing Card',
        subtitle: 'prototype',
        projectId: 'd-99',
        createdAt: 2000,
        updatedAt: 4200,
      },
    ],
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Inspect and build card', createdAt: 1000 },
      { id: 'r1', role: 'reasoning', text: 'Planning file edits first', status: 'completed', durationMs: 850, createdAt: 1200 },
      {
        id: 't1',
        role: 'tool',
        text: 'Executed command',
        createdAt: 1500,
        toolEvent: {
          callId: 'c1',
          tool: 'run_command',
          label: 'Checked Node',
          status: 'completed',
          category: 'command',
          command: 'node -v',
          exitCode: 0,
          outputPreview: 'v26.11.1',
          durationMs: 120,
          startedAt: 1500,
          finishedAt: 1620,
        },
      },
      {
        id: 't2',
        role: 'tool',
        text: 'Edited styles.css',
        createdAt: 2000,
        toolEvent: {
          callId: 'c2',
          tool: 'Edit',
          label: 'Edited styles.css',
          status: 'completed',
          category: 'file_edit',
          fileOp: {
            action: 'edit',
            path: 'styles.css',
            addedLines: 2,
            removedLines: 1,
            diffPreview: '-color: red;\n+color: blue;\n+gap: 8px;',
          },
          durationMs: 90,
          startedAt: 2000,
          finishedAt: 2090,
        },
      },
      {
        id: 'a1',
        role: 'assistant',
        text: [
          '## Summary',
          '',
          '| Step | Status |',
          '| --- | --- |',
          '| Node | v26.11.1 |',
          '',
          '- [x] Updated `file:///tmp/styles.css`',
          '',
          'See [Example Docs](https://example.com/docs).',
        ].join('\n'),
        createdAt: 4200,
      },
    ],
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={timelineChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={onOpenArtifactId}
          onPreviewAttachment={vi.fn()}
          onOpenWebUrl={onOpenWebUrl}
          onCopyText={onCopyText}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  expect(document.body.textContent).toContain('Worked for 3.2s · 3 steps');
  expect(document.body.textContent).toContain('Files changed (1)');
  expect(document.body.textContent).toContain('Antigravity · 3 steps · 3.2s · 150 tokens');
  expect(document.querySelector('.om-sa-md-table')).toBeTruthy();
  expect(document.querySelector('.om-sa-md-task')).toBeTruthy();

  // Completed turn auto-collapses the Work Log while showing FilesChangedCard below assistant summary
  expect(document.querySelector('.om-sa-work-items')).toBeNull();
  const assistantEl = document.querySelector('.om-sa-assistant-content')!;
  const filesChangedEl = document.querySelector('.om-sa-files-changed')!;
  expect(assistantEl.compareDocumentPosition(filesChangedEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(filesChangedEl.textContent).toContain('styles.css');
  expect(filesChangedEl.querySelector('.om-sa-diff-pre')).toBeNull();
  await act(async () => {
    filesChangedEl.querySelector<HTMLButtonElement>('.om-sa-file-row-trigger')!.click();
  });
  await flush();
  expect(filesChangedEl.querySelector('.om-sa-diff-pre')?.textContent).toContain('+gap: 8px;');

  // Expand Work Log and verify command + diff lines
  const workBtn = document.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
  await act(async () => workBtn.click());
  await flush();
  expect(document.body.textContent).toContain('Thought for 850ms');
  expect(document.body.textContent).toContain('Checked Node');
  expect(document.body.textContent).toContain('exit 0');

  // Deliverable card & guided actions & viewer link button & file chip
  const deliverableBtn = document.querySelector<HTMLButtonElement>('.om-sa-deliverable-main')!;
  await act(async () => deliverableBtn.click());
  expect(onOpenArtifactId).toHaveBeenCalledWith('design:d-99');
  const deliverableActions = document.querySelector('.om-sa-deliverable-actions');
  expect(deliverableActions?.textContent).toContain('Open editor');
  expect(deliverableActions?.textContent).toContain('Share');
  expect(deliverableActions?.textContent).toContain('Export');

  const webLink = document.querySelector<HTMLAnchorElement>('a[href="https://example.com/docs"]')!;
  await act(async () => webLink.click());
  expect(onOpenWebUrl).toHaveBeenCalledWith('https://example.com/docs');

  const fileChip = document.querySelector<HTMLButtonElement>('.om-sa-file-chip')!;
  await act(async () => fileChip.click());
  expect(onCopyText).toHaveBeenCalledWith('/tmp/styles.css');

  // Verify live active state + plan rendering
  const liveChat: SuperAgentChat = {
    ...timelineChat,
    state: 'running',
    lastTurnDurationMs: undefined,
    turnActivity: {
      phase: 'tool',
      label: 'Running node -v',
      activeToolName: 'run_command',
      startedAt: Date.now() - 1500,
      updatedAt: Date.now(),
      plan: [
        { content: 'Check Node version', status: 'in_progress' },
        { content: 'Write report', status: 'pending' },
      ],
    },
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={liveChat}
          busy
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={onOpenArtifactId}
          onPreviewAttachment={vi.fn()}
          onCopyText={onCopyText}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  expect(document.querySelector('[role="status"]')?.textContent).toContain('Running node -v');
  expect(document.querySelector('.om-sa-plan-card')?.textContent).toContain('Check Node version');
  expect(document.querySelector('.om-sa-deliverables')).toBeNull();

  // Long user prompts stay collapsed until expanded.
  const longPromptChat: SuperAgentChat = {
    ...timelineChat,
    messages: [
      {
        id: 'u-long',
        role: 'user',
        text: Array.from({ length: 12 }, (_, i) => `Brief line ${i + 1}: detailed requirement specification for game loop.`).join('\n'),
        attachments: [{ kind: 'game-project', id: 'g-1', title: 'Make an original game in the spirit of Little Prince' }],
        createdAt: 1000,
      },
    ],
  };
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={longPromptChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={onOpenArtifactId}
          onPreviewAttachment={vi.fn()}
          onCopyText={onCopyText}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  const bubble = document.querySelector('.om-sa-user-bubble-collapsible')!;
  expect(bubble.hasAttribute('data-collapsed')).toBe(true);
  expect(bubble.textContent).toContain('Show full prompt');
  expect(bubble.textContent).toContain('12 lines');

  const promptDisclosure = bubble.querySelector<HTMLButtonElement>('.om-sa-user-bubble-toggle')!;
  await act(async () => {
    promptDisclosure.click();
  });
  await flush();
  expect(bubble.hasAttribute('data-expanded')).toBe(true);
  expect(promptDisclosure.textContent).toContain('Collapse');
  expect(bubble.querySelector('.om-sa-user-bubble-text')?.textContent).toContain('Brief line 12');

  await act(async () => {
    promptDisclosure.click();
  });
  await flush();
  expect(bubble.hasAttribute('data-collapsed')).toBe(true);

  // Direct SimpleMarkdown strikethrough + hr + bare link rendering
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SimpleMarkdown content={'~~old~~\n\n---\n\nVisit https://openmotion.example.com'} onCopyCode={onCopyText} />
      </I18nProvider>,
    );
  });
  await flush();
  expect(document.querySelector('.om-sa-md-del')?.textContent).toBe('old');
  expect(document.querySelector('.om-sa-md-hr')).toBeTruthy();
  expect(document.querySelector<HTMLAnchorElement>('.om-sa-link')?.href).toBe('https://openmotion.example.com/');
});

it('opens clickable Markdown files and web links from Reasoning & Assistant in right Viewer without adding deliverable cards', async () => {
  clearSuperAgentCache();
  const MD_CHAT_ID = '88888888-8888-4888-8888-888888888888';
  const patchBodies: any[] = [];
  const fileReads: string[] = [];
  let currentChat: SuperAgentChat = {
    id: MD_CHAT_ID,
    title: 'Markdown Reference Thread',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    lastTurnDurationMs: 1200,
    artifacts: [],
    approvals: [],
    messages: [
      { id: 'u-md-1', role: 'user', text: 'Check docs', createdAt: 1000 },
      {
        id: 'r-md-1',
        role: 'reasoning',
        text: 'Inspecting [Design Guide](docs/guide.md), `README.md`, and [Docs](https://example.com/guide).',
        status: 'completed',
        durationMs: 420,
        createdAt: 1200,
      },
      {
        id: 'a-md-1',
        role: 'assistant',
        text: 'Reviewed [Design Guide](docs/guide.md) and [Docs](https://example.com/guide).',
        createdAt: 1900,
      },
    ],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({
        conversations: [{
          id: currentChat.id,
          title: currentChat.title,
          engine: currentChat.engine,
          createdAt: 1000,
          updatedAt: currentChat.updatedAt,
          state: currentChat.state,
          artifactCount: currentChat.artifacts.length,
          messageCount: currentChat.messages.length,
        }],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${MD_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${MD_CHAT_ID}` && method === 'PATCH') {
      const body = JSON.parse(String(init?.body || '{}'));
      patchBodies.push(body);
      if (body.addArtifact?.kind === 'web') {
        const webArt: SuperAgentArtifact = {
          id: 'web-ext-1',
          kind: 'web',
          title: body.addArtifact.url,
          url: body.addArtifact.url,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          presentedAt: Date.now(),
        };
        currentChat = { ...currentChat, artifacts: [...currentChat.artifacts, webArt], activeArtifactId: webArt.id };
      }
      return json({ conversation: currentChat });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/file-content`)) {
      const parsed = new URL(url, 'http://localhost');
      const reqPath = parsed.searchParams.get('path') || '';
      fileReads.push(reqPath);
      return json({
        path: reqPath,
        previewUrl: `${SUPER_AGENT_API}/file-content?${new URLSearchParams({ chatId: MD_CHAT_ID, rootKey: 'custom', path: reqPath, raw: '1' })}`,
        content: reqPath === 'packages/brand.md'
          ? '# Brandkit Doc\n\nNested markdown preview.\n'
          : '# Design Guide Heading\n\nDetailed markdown content with [Web Link](https://example.com/guide) and [Brandkit](../packages/brand.md).\n',
        binary: false,
        sizeBytes: 86,
        mimeType: 'text/markdown',
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={MD_CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-work-summary-btn')).toBeTruthy();
  }, { timeout: 5000 });

  // Expand Work Log & Reasoning row
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.click());
  await flush();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-reasoning-trigger')!.click());
  await flush();

  const reasoningBody = container.querySelector('.om-sa-reasoning-body')!;
  expect(reasoningBody).toBeTruthy();
  const reasoningChips = [...reasoningBody.querySelectorAll<HTMLAnchorElement>('a[href*="/super-agent/file-content?"]')];
  expect(reasoningChips.map(c => c.textContent?.trim())).toEqual(['Design Guide', 'README.md']);
  expect(reasoningBody.querySelector<HTMLAnchorElement>('a[href="https://example.com/guide"]')?.className).toBe('om-sa-link');

  // Click [Design Guide] in reasoning -> opens formatted Markdown Preview in right Viewer without adding deliverable cards
  await act(async () => reasoningChips[0].click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-workspace-file-view .om-sa-markdown-doc')).toBeTruthy();
  }, { timeout: 5000 });
  expect(fileReads).toContain('docs/guide.md');
  expect(container.querySelector('.om-sa-markdown-doc h3')?.textContent).toBe('Design Guide Heading');
  expect(container.querySelector('.om-sa-deliverables')).toBeNull();
  expect(patchBodies.some(b => Boolean(b.addArtifact))).toBe(false);

  // Switch between Code and Preview modes in WorkspaceFileArtifactView
  const codeBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-md-mode-btn')].find(b => b.textContent?.trim() === 'Code')!;
  expect(codeBtn).toBeTruthy();
  await act(async () => codeBtn.click());
  await flush();
  expect(container.querySelector('.om-sa-workspace-file-view .om-sa-code-panel')).toBeTruthy();

  const previewBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-md-mode-btn')].find(b => b.textContent?.trim() === 'Preview')!;
  await act(async () => previewBtn.click());
  await flush();
  expect(container.querySelector('.om-sa-workspace-file-view .om-sa-markdown-doc')).toBeTruthy();

  // Click relative Markdown link inside Viewer Preview -> resolves relative path and opens in new tab
  const nestedChip = container.querySelector<HTMLAnchorElement>('.om-sa-markdown-doc a[href*="/super-agent/file-content?"]');
  expect(nestedChip?.textContent?.trim()).toBe('Brandkit');
  expect(Object.fromEntries(new URL(nestedChip!.href).searchParams)).toEqual({ chatId: MD_CHAT_ID, path: 'packages/brand.md', rootKey: 'custom', raw: '1' });
  const activeTab = container.querySelector('.om-sa-viewer [role="tab"][aria-selected="true"]');
  for (const modifier of ['ctrlKey', 'metaKey']) {
    document.addEventListener('click', event => event.preventDefault(), { once: true });
    await act(async () => { nestedChip!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true })); });
    expect(container.querySelector('.om-sa-viewer [role="tab"][aria-selected="true"]')).toBe(activeTab);
    expect(container.querySelector('.om-sa-markdown-doc h3')?.textContent).toBe('Design Guide Heading');
    expect(fileReads).not.toContain('packages/brand.md');
  }
  await act(async () => nestedChip!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-markdown-doc h3')?.textContent).toBe('Brandkit Doc');
  }, { timeout: 5000 });
  expect(fileReads).toContain('packages/brand.md');
  expect(container.querySelector('.om-sa-deliverables')).toBeNull();
  expect(patchBodies.some(b => Boolean(b.addArtifact))).toBe(false);

  // Click web Markdown link directly in Assistant message -> opens in right Viewer locally without mutating chat artifacts
  const assistantLink = container.querySelector<HTMLAnchorElement>('.om-sa-assistant-content a[href="https://example.com/guide"]')!;
  await act(async () => assistantLink.click());
  await flush();
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('[data-testid="mock-web-browser"]')?.textContent).toContain('https://example.com/guide');
  }, { timeout: 5000 });
  expect(patchBodies.some(b => Boolean(b.addArtifact))).toBe(false);
  expect(container.querySelector('.om-sa-deliverables')).toBeNull();
});

it('enters pure Coding mode from Explore more and renders sidebar/header intent icons', async () => {
  const createdId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  let capturedTurnBody: Record<string, any> | null = null;

  const chatsList: SuperAgentChatSummary[] = [
    {
      id: CHAT_ID,
      title: 'Fix parser bug',
      intent: 'coding',
      engine: 'codex',
      state: 'running',
      artifactCount: 0,
      messageCount: 1,
      updatedAt: 4000,
      createdAt: 1000,
    },
    {
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      title: 'Landing Prototype',
      intent: 'website',
      engine: 'codex',
      state: 'idle',
      artifactCount: 1,
      messageCount: 2,
      updatedAt: 3000,
      createdAt: 1000,
    },
    summarizeSuperAgentChat({
      ...sampleChat,
      id: 'e02bd75e-6976-4c50-9324-a8d7cbe35f40',
      title: 'Mobile prototype',
      intent: 'website',
      state: 'idle',
      activeArtifactId: sampleChat.artifacts[0].id,
      artifacts: [{ ...sampleChat.artifacts[0], scenario: 'mobile-app' }],
    }),
    summarizeSuperAgentChat({
      ...sampleChat,
      id: '2923b1ec-3847-4d43-889c-2c3af5dceb2d',
      title: 'Editable document',
      intent: 'website',
      state: 'waiting',
      artifacts: [{ ...sampleChat.artifacts[0], scenario: 'document' }],
    }),
    summarizeSuperAgentChat({
      ...sampleChat,
      id: '9d71301a-2eb7-4bea-b87b-4d6c801f2552',
      title: 'Generated product video',
      intent: 'video',
      state: 'idle',
      messages: [],
      artifacts: [{ id: 'generated', kind: 'asset-video', title: 'Product clip', createdAt: 1000, updatedAt: 1000 }],
    }),
    summarizeSuperAgentChat({
      ...sampleChat,
      id: '491ee881-b25c-4bf4-bcab-aa1b4e183a4c',
      title: 'Video model draft',
      intent: 'video',
      state: 'running',
      artifacts: [],
      messages: [{
        id: 'video-prompt',
        role: 'user',
        text: 'Show the product in motion',
        createdAt: 1000,
        contextTags: [{ kind: 'mode', label: 'Video', tone: 'video', icon: 'clapperboard-line' }],
      }],
    }),
    summarizeSuperAgentChat({
      ...sampleChat,
      id: '51ac4baa-0d92-4f70-8ba4-0666af5fb3b5',
      title: 'Exported motion graphics',
      intent: 'video',
      state: 'idle',
      messages: [],
      artifacts: [{ id: 'export', kind: 'motion-export', title: 'Motion · MP4', createdAt: 1000, updatedAt: 1000 }],
    }),
    {
      id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      title: 'Promo Reel',
      intent: 'video',
      engine: 'codex',
      state: 'failed',
      artifactCount: 0,
      messageCount: 2,
      updatedAt: 2000,
      createdAt: 1000,
    },
    {
      id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
      title: 'Explain OAuth tokens',
      intent: 'chat',
      pinned: true,
      engine: 'codex',
      state: 'idle',
      artifactCount: 0,
      messageCount: 2,
      updatedAt: 1000,
      createdAt: 1000,
    },
  ];

  const codingChat: SuperAgentChat = {
    ...sampleChat,
    id: CHAT_ID,
    title: 'Fix parser bug',
    intent: 'coding',
    state: 'running',
    artifacts: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({
        agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: chatsList });
    }
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      return json({ conversation: { ...codingChat, id: createdId, state: 'idle', title: 'New conversation', messages: [] } });
    }
    if (url === `${SUPER_AGENT_API}/chats/${createdId}/turn` && init?.method === 'POST') {
      capturedTurnBody = init.body ? JSON.parse(String(init.body)) : null;
      return json({
        conversation: {
          ...codingChat,
          id: createdId,
          title: 'Inspect package.json',
          intent: 'coding',
          workingDir: capturedTurnBody?.workingDir,
          messages: [{ id: 'u-1', role: 'user', text: capturedTurnBody?.text, createdAt: Date.now() }],
        },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}`) {
      return json({ conversation: codingChat });
    }
    return json({});
  }) as any;

  // Verify the Coding entry, pure coding workspace, and submit payload.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  // Sidebar rows keep their intent icons and place status indicators according to the task state.
  expect(document.querySelector('.om-sa-chat-icon[data-intent="coding"][data-tone="coding"]')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-status[data-state="running"] svg')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-status[data-state="running"] .om-sa-chat-dot')).toBeNull();
  expect(document.querySelector('.om-sa-chat-icon[data-intent="website"][data-tone="agent"]')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-status[data-state="completed"] .om-sa-chat-dot')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-icon[data-intent="video"][data-tone="video"]')).toBeTruthy();
  expect(document.querySelector('.om-sa-chat-status-badge[data-state="failed"]')?.textContent).toBe('Stopped');
  expect(document.querySelector('.om-sa-chat-icon[data-intent="chat"][data-tone="neutral"]')).toBeTruthy();

  const iconForTask = (title: string) => [...container.querySelectorAll('.om-sa-chat-row-btn')]
    .find(row => row.querySelector('.om-sa-chat-title')?.textContent === title)
    ?.querySelector('.om-sa-chat-icon svg')?.getAttribute('data-remix-icon');
  expect(iconForTask('Landing Prototype')).toBe('layout-line');
  expect(iconForTask('Mobile prototype')).toBe('smartphone-line');
  expect(iconForTask('Editable document')).toBe('file-text-line');
  expect(document.querySelector('.om-sa-chat-status-badge[data-state="waiting"]')?.textContent).toBe('Approval needed');
  expect(iconForTask('Promo Reel')).toBe('movie-line');
  expect(iconForTask('Generated product video')).toBe('clapperboard-line');
  expect(iconForTask('Video model draft')).toBe('clapperboard-line');
  expect(iconForTask('Exported motion graphics')).toBe('movie-line');

  const more = container.querySelector<HTMLButtonElement>('.om-sa-starter-card-more')!;
  await act(async () => more.click());
  const items = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-more-menu .om-sa-more-item')];
  expect(items.map(item => item.textContent)).toEqual([
    'Research a topic',
    'Visualization',
    'Document',
    'Generate image',
    'Build a website',
    'Create audio',
    'Coding',
  ]);
  const codingItem = items.find(item => item.textContent === 'Coding')!;
  await act(async () => codingItem.click());
  await flush();

  expect(document.body.textContent).toContain('Code, debug & ship');
  expect(document.querySelector('.om-sa-showcase-panel')).toBeNull();
  expect(document.body.textContent).toContain('Workspace folder');
  expect(document.body.textContent).toContain('General coding');
  expect(document.querySelector('.om-sa-stream-title')).toBeNull();

  // Set working folder via popover
  const folderBtn = [...document.querySelectorAll('.om-sa-composer-top-pill')].find(
    el => el.textContent?.includes('Workspace folder'),
  ) as HTMLButtonElement;
  await act(async () => folderBtn.click());
  await flush();
  const folderInput = document.querySelector<HTMLInputElement>('.om-sa-mode-url-input')!;
  await act(async () => {
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    proto.call(folderInput, '/tmp/my-repo');
    folderInput.dispatchEvent(new Event('input', { bubbles: true }));
    folderInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const applyBtn = [...document.querySelectorAll('.om-sa-popover-pill')].find(
    el => el.textContent === 'Apply',
  ) as HTMLButtonElement;
  await act(async () => applyBtn.click());
  await flush();

  // Submit prompt and verify clean coding turn payload (no [Mode: ...] noise)
  await typeInComposer(getComposerEditor(), 'Inspect package.json');
  await flush();
  const sendBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
  await act(async () => sendBtn.click());
  await flush();

  expect(capturedTurnBody).toBeTruthy();
  expect(capturedTurnBody?.mode).toBe('coding');
  expect(capturedTurnBody?.workingDir).toBe('/tmp/my-repo');
  expect(capturedTurnBody?.text).toBe('Inspect package.json');

  // 2. Active coding chat renders coding intent icon in header
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  expect(document.querySelector('.om-sa-stream-title-icon[data-tone="coding"]')).toBeTruthy();
});

it('dispatches existing-chat handoffs only to the matching loaded conversation', async () => {
  clearSuperAgentCache();
  const chat: SuperAgentChat = {
    ...sampleChat, title: 'Publishable game', intent: 'game', state: 'running', approvals: [],
    artifacts: [], activeArtifactId: undefined,
  };
  const otherChat: SuperAgentChat = {
    ...chat, id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', title: 'Another conversation', state: 'idle',
  };
  const chatPath = `${SUPER_AGENT_API}/chats`;
  const onChatIdChange = vi.fn();
  const postToChat = vi.fn();
  let finishTurn!: () => void;
  const turnInFlight = new Promise<void>(resolve => { finishTurn = resolve; });
  const fallbackFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith(chatPath) && init?.method === 'POST') {
      postToChat(url, JSON.parse(String(init.body)));
      if (url === `${chatPath}/${CHAT_ID}/turn`) await turnInFlight;
      return Response.json({ conversation: chat });
    }
    if (url === `${chatPath}/${CHAT_ID}`) return Response.json({ conversation: chat });
    if (url === `${chatPath}/${otherChat.id}`) return Response.json({ conversation: otherChat });
    return fallbackFetch(input, init);
  };

  const render = (chatId: string | null) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={chatId} onChatIdChange={onChatIdChange}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  const title = () => container.querySelector('.om-sa-stream-title')?.textContent;
  const instructions = 'Start with Step 1 · Get a Mini Game AppID.';
  const handoff = (prompt: string) => act(async () => queueSuperAgentHandoff({
    existingChatId: CHAT_ID, newChat: false, autoSend: true, mode: 'game', prompt, hiddenInstructions: instructions,
  }));

  await render(CHAT_ID);
  await vi.waitFor(() => expect(title()).toBe(chat.title));
  await handoff('Publish the game to Douyin');
  expect(postToChat).toHaveBeenCalledExactlyOnceWith(`${chatPath}/${CHAT_ID}/turn`, expect.objectContaining({
    text: 'Publish the game to Douyin', hiddenInstructions: instructions, mode: 'game', followUpBehavior: 'queue',
  }));

  await handoff('Follow-up queued before navigating');
  await render(otherChat.id);
  await vi.waitFor(() => expect(title()).toBe(otherChat.title));
  await act(async () => finishTurn());
  await flush();
  expect(title()).toBe(otherChat.title);

  await render(null);
  await handoff('Handoff with no conversation');
  await flush();
  expect(postToChat).toHaveBeenCalledTimes(1);
  expect(onChatIdChange).not.toHaveBeenCalled();
});

it('binds a standalone publish session to the conversation holding the game and routes TapTap back to it', async () => {
  clearSuperAgentCache();
  resetGamePublishStore();
  const gameArtifact: SuperAgentArtifact = {
    id: 'taptap-game-artifact', kind: 'game-project', projectId: 'taptap-game',
    title: 'Mahjong', url: '/motion-api/games/taptap-game/play/index.html', createdAt: 1000, updatedAt: 1000,
  };
  const chat: SuperAgentChat = {
    ...sampleChat, title: 'Mahjong conversation', intent: 'game', state: 'idle', approvals: [],
    artifacts: [gameArtifact], activeArtifactId: gameArtifact.id,
  };
  const chatPath = `${SUPER_AGENT_API}/chats`;
  const onChatIdChange = vi.fn();
  const postToChat = vi.fn();
  const fallbackFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith(chatPath) && init?.method === 'POST') {
      postToChat(url, JSON.parse(String(init.body)));
      return Response.json({ conversation: chat });
    }
    if (url === `${chatPath}/${CHAT_ID}`) return Response.json({ conversation: chat });
    return fallbackFetch(input, init);
  };
  const render = (chatId: string | null) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={chatId} onChatIdChange={onChatIdChange}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  const title = () => container.querySelector('.om-sa-stream-title')?.textContent;
  const openPanel = () => gamePublishActions.open({ artifactId: gameArtifact.id, chatId: null, gameId: 'taptap-game', gameTitle: 'Mahjong', artifact: gameArtifact });

  // Opened from a standalone preview: no conversation yet.
  openPanel();
  // The conversation that holds the game binds the session.
  await render(CHAT_ID);
  await vi.waitFor(() => expect(title()).toBe(chat.title));
  expect(gamePublishSessionFor(gameArtifact.id)?.chatId).toBe(CHAT_ID);

  // Back in the game library, the panel reopens without a conversation and keeps the binding.
  await render(null);
  openPanel();
  expect(gamePublishSessionFor(gameArtifact.id)?.chatId).toBe(CHAT_ID);

  // Choosing TapTap and confirming goes back to that conversation instead of starting another one.
  await act(async () => gamePublishActions.choose(gameArtifact.id, 'taptap'));
  await act(async () => gamePublishActions.confirmAgentHandoff(gameArtifact.id));
  expect(onChatIdChange).toHaveBeenCalledWith(CHAT_ID);
  expect(postToChat).not.toHaveBeenCalledWith(chatPath, expect.anything());
  await render(CHAT_ID);
  await vi.waitFor(() => expect(postToChat).toHaveBeenCalledWith(`${chatPath}/${CHAT_ID}/turn`, expect.objectContaining({
    text: 'Publish “Mahjong” to TapTap', mode: 'game',
  })));
  expect(postToChat).toHaveBeenCalledTimes(1);
});

async function openDouyinPublishPanel(lookup: 'linked' | 'empty' | 'failed', lookupDelay?: Promise<void>) {
  clearSuperAgentCache();
  resetGamePublishStore();
  (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'CN';
  const game: GameCard = {
    id: `douyin-publish-${lookup}`, title: 'Sling Castle', description: '',
    source: 'mine', status: 'ready', genre: 'casual', style: null, setting: null,
    multiplayer: false, maxPlayers: 1, cover: null,
    playUrl: `/motion-api/games/douyin-publish-${lookup}/play/index.html`,
    plays: 0, likes: 0, dislikes: 0, reaction: 0, favorite: false,
    remixOf: null, controls: '', createdAt: '2026-01-01', updatedAt: '2026-01-01',
  };
  const linkedArtifact: SuperAgentChat['artifacts'][number] = {
    id: 'linked-game-artifact', kind: 'game-project', projectId: game.id,
    title: game.title, url: game.playUrl, createdAt: 1000, updatedAt: 1000,
  };
  const linkedChat: SuperAgentChat = {
    ...sampleChat, id: '377c349c-4da5-4bed-9d4d-4ea488d44d2f', title: 'Original Sling Castle conversation',
    intent: 'game', state: 'idle', messages: [], approvals: [], artifacts: [linkedArtifact], activeArtifactId: linkedArtifact.id,
  };
  const onChatIdChange = vi.fn();
  const lookupChat = vi.fn();
  const loadLinkedChat = vi.fn();
  const postToChat = vi.fn();
  const baseFetch = globalThis.fetch;
  const chatPath = `${SUPER_AGENT_API}/chats`;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/motion-api/games') return Response.json({ games: [game] });
    if (url === '/motion-api/settings/account') return Response.json({ state: 'signed-out' });
    if (url.startsWith(chatPath) && init?.method === 'POST') {
      postToChat(url, JSON.parse(String(init.body)));
      return Response.json({ conversation: linkedChat });
    }
    if (url === `${chatPath}?gameId=${game.id}`) {
      lookupChat();
      await lookupDelay;
      if (lookup === 'failed') return Response.json({ error: 'Lookup service unavailable' }, { status: 503 });
      return Response.json({ conversations: lookup === 'linked' ? [summarizeSuperAgentChat(linkedChat)] : [] });
    }
    if (url === `${chatPath}/${linkedChat.id}`) {
      loadLinkedChat();
      return Response.json({ conversation: linkedChat });
    }
    return baseFetch(input, init);
  };

  const render = (chatId: string | null) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace active chatId={chatId} requestedMode="game" requestedGameId={chatId ? null : game.id}
        onChatIdChange={onChatIdChange} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
        onOpenAsset={vi.fn()} onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
      />
    </I18nProvider>,
  ));
  const panel = () => container.querySelector('aside[aria-label="Publish panel"]');
  await render(null);
  const publish = () => container.querySelector<HTMLButtonElement>('.om-sa-publish-trigger');
  await vi.waitFor(() => expect(publish()).toBeTruthy());
  await act(async () => publish()!.click());
  const douyin = panel()!.querySelector<HTMLElement>('[role="radio"][aria-label="Douyin Mini Game"]');
  expect(douyin).toBeTruthy();
  await act(async () => douyin!.click());

  return { render, panel, chatPath, linkedChat, onChatIdChange, lookupChat, loadLinkedChat, postToChat };
}

it('completes Douyin Mini Game publishing directly inside the right-hand panel without switching chats or posting turns', async () => {
  const { panel, onChatIdChange, lookupChat, loadLinkedChat, postToChat } = await openDouyinPublishPanel('linked');
  expect(lookupChat).not.toHaveBeenCalled();
  expect(loadLinkedChat).not.toHaveBeenCalled();
  expect(onChatIdChange).not.toHaveBeenCalled();
  expect(postToChat).not.toHaveBeenCalled();
  expect(panel()?.querySelector('h2')?.textContent).toBe('Douyin Mini Game');
  expect(panel()?.textContent).toContain('Get a Mini Game AppID');
  const nextStep = [...panel()!.querySelectorAll('button')].find(button => button.textContent === 'Next step');
  expect(nextStep).toBeTruthy();
  await act(async () => nextStep!.click());
  expect(panel()?.textContent).toContain('I uploaded it');
  expect(postToChat).not.toHaveBeenCalled();
});

it('auto-sends queued game handoffs from Game Studio, renders gamepad-line icon, and views/codes game artifacts', async () => {
  const GAME_CHAT_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const GAME_ID = 'game-star-99';
  let createBody: any = null;
  let turnBody: any = null;
  const onOpenGameStudio = vi.fn();

  const gameChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Neon wave dodger',
    intent: 'game',
    engine: 'codex',
    model: 'gpt-5',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [
      { id: 'm1', role: 'user', text: 'Build Neon wave dodger', createdAt: 1001 },
      { id: 'm2', role: 'assistant', text: 'Ready to play in the Artifact Viewer.', createdAt: 1002 },
    ],
    artifacts: [
      {
        id: `game:${GAME_ID}`,
        kind: 'game-project',
        title: 'Star Dodge',
        subtitle: 'shooter · Game Studio',
        projectId: GAME_ID,
        scenario: 'portrait',
        revision: 'rev-game-1',
        url: `/motion-api/games/${GAME_ID}/play/index.html`,
        createdAt: 1002,
        updatedAt: 1002,
      },
    ],
    activeArtifactId: `game:${GAME_ID}`,
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({
        agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] }],
      });
    }
    if (url.startsWith('/motion-api/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        runtimes: [
          {
            id: 'local-direct',
            kind: 'local-direct',
            name: 'This computer',
            status: 'online',
            agents: [
              { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5' }] },
            ],
            runnableAgentIds: ['codex'],
          },
        ],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({
        conversations: [
          {
            id: GAME_CHAT_ID,
            title: 'Star Dodge',
            intent: 'game',
            engine: 'codex',
            state: 'idle',
            artifactCount: 1,
            messageCount: 2,
            createdAt: 1000,
            updatedAt: 2000,
          },
        ],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      createBody = init.body ? JSON.parse(String(init.body)) : {};
      return json({
        conversation: { ...gameChat, messages: [], artifacts: [], activeArtifactId: undefined },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/turn` && init?.method === 'POST') {
      turnBody = init.body ? JSON.parse(String(init.body)) : {};
      return json({ conversation: gameChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}`) {
      return json({ conversation: gameChat });
    }
    if (url === `/motion-api/games/${GAME_ID}/files`) {
      return json({
        files: [
          { path: 'vendor/three-helper.js', bytes: 128 },
          { path: 'design/plan.md', bytes: 48 },
          { path: 'logic.js', bytes: 32 },
          { path: 'index.html', bytes: 64 },
        ],
      });
    }
    if (url.startsWith(`/motion-api/games/${GAME_ID}/play/index.html`)) {
      return new Response('<!doctype html><canvas id="dodge"></canvas>', { status: 200 });
    }
    if (url.startsWith(`/motion-api/games/${GAME_ID}/play/logic.js`)) {
      return new Response('console.log("star dodge");', { status: 200 });
    }
    return json({});
  }) as any;

  queueSuperAgentHandoff(buildSuperAgentHandoff(
    {
      kind: 'game-project',
      id: GAME_ID,
      title: 'Neon wave dodger',
      subtitle: 'shooter · Single player',
      genre: 'shooter',
    },
    {
      prompt: 'Brief: Neon wave dodger',
      autoSend: true,
      newChat: true,
    },
  ));

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenGameStudio={onOpenGameStudio}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  // Auto-dispatched queued game handoff with game intent & attachment
  expect(createBody?.intent).toBe('game');
  expect(turnBody?.mode).toBe('game');
  expect(turnBody?.attachments?.[0]?.id).toBe(GAME_ID);

  // The sidebar identifies game conversations; the header title is an icon-free rename button.
  const sidebarIconSvg = document.querySelector('.om-sa-chat-icon[data-intent="game"] svg');
  expect(sidebarIconSvg?.getAttribute('data-remix-icon')).toBe('gamepad-line');
  const headerTitle = container.querySelector<HTMLButtonElement>('.om-sa-stream-title')!;
  expect(headerTitle.querySelector('svg')).toBeNull();
  expect(headerTitle.title).toBe('Rename conversation');
  await act(async () => headerTitle.click());
  const titleInput = container.querySelector<HTMLInputElement>('.om-sa-head-rename input')!;
  expect(titleInput.value).toBe(headerTitle.textContent);
  expect(titleInput.parentElement?.querySelector('svg')).toBeNull();
  await act(async () => titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(container.querySelector('.om-sa-stream-title')).toBeTruthy();
  expect(container.querySelector('.om-sa-stream-head .om-sa-model-trigger')).toBeNull();
  expect(container.querySelector('.om-sa-stream-head .om-app-agent-header-sep')).toBeNull();
  expect(container.querySelector('.om-sa-composer .om-sa-model-trigger')).toBeTruthy();
  expect(container.querySelector('.om-sa-stream-head button[aria-label="Artifact Viewer"]')).toBeTruthy();

  // Viewer opens game iframe in portrait viewport & supports Code inspection + Open in Game Studio
  const viewer = document.querySelector('.om-sa-viewer')!;
  expect(viewer).toBeTruthy();
  // Share belongs in the active tab toolbar (emphasized), never in the outer browser window tab strip
  expect(viewer.querySelector('.om-sa-viewer-tabs-bar .om-web-publish-trigger')).toBeNull();
  const toolbarShareBtn = viewer.querySelector('.om-sa-viewer-toolbar .om-sa-share-trigger');
  expect(toolbarShareBtn).toBeTruthy();
  expect(toolbarShareBtn?.querySelector('.om-web-publish-trigger-label')?.textContent).toBe('Share');
  expect(toolbarShareBtn?.querySelector('svg')).toBeNull();
  expect(toolbarShareBtn?.hasAttribute('title')).toBe(false);
  // User's own game does not clutter the toolbar with an Attach to Chat button
  expect(viewer.querySelector('.om-sa-viewer-toolbar .om-sa-game-use-btn')).toBeNull();
  // Non-web game tab omits disabled Back/Forward browser history arrows
  expect(viewer.querySelector('.om-sa-nav-btns button[aria-label="Back"]')).toBeNull();
  expect(viewer.querySelector('.om-sa-nav-btns button[aria-label="Forward"]')).toBeNull();
  expect(viewer.querySelector('.om-sa-game-studio-views button[aria-label="Reload"]')).toBeTruthy();
  const stage = viewer.querySelector('.om-sa-iframe-stage');
  expect(stage?.getAttribute('data-viewport')).toBe('mobile');
  const iframe = viewer.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toContain(`/motion-api/games/${GAME_ID}/play/index.html`);

  const menuBtn = viewer.querySelector('button[aria-label="Browser options"]') as HTMLButtonElement;
  expect(menuBtn).toBeTruthy();
  const annotateButton = viewer.querySelector('.om-sa-viewer-toolbar button[aria-label="Annotate"]');
  expect(annotateButton?.textContent).toBe('');
  expect(annotateButton?.querySelector('svg')?.getAttribute('data-remix-icon')).toBe('pen-nib-line');
  expect(viewer.querySelector('.om-sa-viewer-toolbar button[aria-label="Capture screenshot to chat"]')).toBeNull();
  await act(async () => menuBtn.click());
  await flush();
  const previewMenu = document.querySelector('.om-sa-browser-menu');
  expect(previewMenu?.textContent).toContain('Console & errors');
  expect(previewMenu?.textContent).not.toContain('Capture screenshot to chat');
  // The user's own games no longer offer an Attach entry in the browser menu.
  expect(previewMenu?.textContent).not.toContain('Attach');
  await act(async () => menuBtn.click());
  await flush();

  // Responsive viewport dropdown switches Game preview viewports without adding a secondary bar
  const deviceBtn = viewer.querySelector('button[aria-label="Viewport presets"]') as HTMLButtonElement;
  expect(deviceBtn).toBeTruthy();
  await act(async () => deviceBtn.click());
  await flush();
  expect(viewer.querySelector('.om-sa-device-bar')).toBeNull();
  const deviceMenu = document.querySelector('.om-sa-device-menu');
  expect(deviceMenu).toBeTruthy();
  const desktopPresetBtn = [...deviceMenu!.querySelectorAll('button')].find(b => b.textContent?.includes('Desktop')) as HTMLButtonElement;
  expect(desktopPresetBtn).toBeTruthy();
  await act(async () => desktopPresetBtn.click());
  await flush();
  expect(stage?.getAttribute('data-viewport')).toBe('desktop');
  expect(document.querySelector('.om-sa-device-menu')).toBeNull();

  // Game Studio keeps the Code view in the single-row header.
  expect(viewer.querySelector('.om-sa-viewer-tabs-bar')).toBeNull();
  const codeTabBtn = viewer.querySelector('.om-sa-game-studio-tabs [role="tab"][data-tab-id="code"]') as HTMLButtonElement;
  expect(codeTabBtn).toBeTruthy();
  await act(async () => codeTabBtn.click());
  await vi.waitFor(async () => {
    await flush();
    expect(viewer.textContent).toContain('<canvas id="dodge"></canvas>');
  }, { timeout: 5000 });
  expect(viewer.textContent).toContain('index.html');
  expect(viewer.querySelector('.om-sa-code-sidebar')).toBeTruthy();
  expect(viewer.querySelector('button[aria-label="Copy"]')).toBeTruthy();
  // vendor/ folder is collapsed by default while design/ is expanded
  const folders = [...viewer.querySelectorAll('details.om-sa-code-folder')] as HTMLDetailsElement[];
  const designFolder = folders.find(el => el.textContent?.includes('design'));
  const vendorFolder = folders.find(el => el.textContent?.includes('vendor'));
  expect(designFolder?.hasAttribute('open')).toBe(true);
  expect(vendorFolder?.hasAttribute('open')).toBe(false);

  await act(async () => menuBtn.click());
  await flush();
  const openStudioBtn = [...document.querySelectorAll('.om-sa-browser-menu button')].find(b => b.textContent?.includes('Open in Game Studio')) as HTMLButtonElement;
  expect(openStudioBtn).toBeTruthy();
  await act(async () => openStudioBtn.click());
  expect(onOpenGameStudio).toHaveBeenCalledWith(GAME_ID);
});

it('keeps a trial tab and viewer closed when the player closes them while chat persistence is still in flight, including replays of a persisted game', async () => {
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  onTestFinished(() => vi.unstubAllGlobals());
  clearSuperAgentCache();
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const baseFetch = globalThis.fetch;
  // A game-mode chat without messages keeps the template gallery on screen while an Agent chat is active,
  // so playing a template goes through the chat artifact persistence path.
  let currentChat: SuperAgentChat = {
    ...sampleChat, title: 'Trial play chat', intent: 'game', state: 'idle', approvals: [],
    messages: [], artifacts: [], activeArtifactId: undefined,
  };
  const patchBodies: Array<Record<string, any>> = [];
  const pendingPatches: Array<() => void> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'PATCH') {
      const body = JSON.parse(String(init?.body || '{}'));
      patchBodies.push(body);
      // Hold the response so the player can close the trial while the persistence is still running.
      return new Promise<Response>(resolve => {
        pendingPatches.push(() => {
          const added = body.addArtifact as Partial<SuperAgentArtifact>;
          const artifact: SuperAgentArtifact = {
            id: String(added.id),
            kind: 'game-project',
            title: added.title ?? '',
            subtitle: added.subtitle,
            ...(added.projectId ? { projectId: added.projectId } : {}),
            scenario: added.scenario,
            revision: added.revision,
            url: added.url,
            createdAt: 3000 + patchBodies.length,
            updatedAt: 3000 + patchBodies.length,
            presentedAt: 3000 + patchBodies.length,
          };
          currentChat = {
            ...currentChat,
            artifacts: [...currentChat.artifacts.filter(item => item.id !== artifact.id), artifact],
            activeArtifactId: artifact.id,
            updatedAt: 3000 + patchBodies.length,
          };
          resolve(json({ conversation: currentChat }));
        });
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}`) return json({ conversation: currentChat });
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={CHAT_ID} requestedMode="game" onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const viewerPane = () => container.querySelector('.om-sa-viewer-slot');
  const gameFrame = (title: string) => viewerPane()?.querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`);
  // Game Studio mode lists trial tabs in its switcher popover, which portals outside the workspace root.
  const openTabSwitcher = async () => {
    await act(async () => viewerPane()!.querySelector<HTMLButtonElement>('.om-sa-game-target-trigger')!.click());
    await flush();
    expect(document.querySelector('.om-sa-game-switcher-popover')).toBeTruthy();
  };
  const switchTabTitles = () => [...document.querySelectorAll('.om-sa-game-tab-text strong')].map(tab => tab.textContent);
  const activeTabLabel = () => viewerPane()?.querySelector('.om-sa-game-target-label')?.textContent;
  const closeTabSwitcher = async () => {
    await act(async () => document.body.click());
    await flush();
  };
  const closeSwitcherTab = async (title: string) => {
    const row = [...document.querySelectorAll('.om-sa-game-tab-row')]
      .find(item => item.querySelector('.om-sa-game-tab-text strong')?.textContent === title)!;
    expect(row).toBeTruthy();
    await act(async () => row.querySelector<HTMLButtonElement>('.om-sa-game-tab-close')!.click());
    await flush();
  };
  const playTemplate = async (gameId: string, query: string) => {
    const search = container.querySelector<HTMLInputElement>('.om-sa-game-search input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, query);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    const cover = container.querySelector<HTMLButtonElement>(`.om-sa-game-tile[data-game-preview-id="${gameId}"] .om-sa-game-tile-cover`)!;
    expect(cover).toBeTruthy();
    await act(async () => cover.click());
    await flush();
  };
  const settlePersistence = async () => {
    expect(pendingPatches).toHaveLength(1);
    const settle = pendingPatches.shift()!;
    await act(async () => { settle(); await Promise.resolve(); });
    await flush();
  };

  // 1. A plain play keeps its tab and viewer once the persistence lands.
  await playTemplate('gate-legion', 'Gate Legion');
  await vi.waitFor(() => expect(gameFrame('Gate Legion')).toBeTruthy(), { timeout: 5000 });
  expect(viewerPane()).toBeTruthy();
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion']);
  await closeTabSwitcher();
  expect(patchBodies.map(body => body.addArtifact?.id)).toEqual(['game:gate-legion']);
  await settlePersistence();
  expect(viewerPane()).toBeTruthy();
  expect(gameFrame('Gate Legion')).toBeTruthy();

  // 2. Closing a trial tab while its PATCH is in flight is a deliberate dismissal.
  await playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(gameFrame('Sky Runner')).toBeTruthy(), { timeout: 5000 });
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion', 'Sky Runner']);
  await closeSwitcherTab('Sky Runner');
  expect(activeTabLabel()).toBe('Gate Legion');

  // 3. The resolving snapshot set the artifact active: it must not re-add that tab or take the viewer.
  await settlePersistence();
  expect(activeTabLabel()).toBe('Gate Legion');
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion']);
  await closeTabSwitcher();
  // The artifact itself is still persisted, so the conversation keeps it available.
  expect(currentChat.artifacts.map(item => item.id)).toEqual(['game:gate-legion', 'game:sky-runner']);
  expect(currentChat.activeArtifactId).toBe('game:sky-runner');

  // 4. Playing that game by hand again reopens it and stays open after its persistence lands.
  await playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(gameFrame('Sky Runner')).toBeTruthy(), { timeout: 5000 });
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion', 'Sky Runner']);
  await closeTabSwitcher();
  await settlePersistence();
  expect(viewerPane()).toBeTruthy();
  expect(activeTabLabel()).toBe('Sky Runner');
  expect(gameFrame('Sky Runner')).toBeTruthy();

  // 5. Replaying an already-persisted game is the same in-flight race: closing its tab must stick, because
  // the server bumps `presentedAt` and sets `activeArtifactId` for the replay too.
  await playTemplate('gate-legion', 'Gate Legion');
  await vi.waitFor(() => expect(gameFrame('Gate Legion')).toBeTruthy(), { timeout: 5000 });
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Gate Legion', 'Sky Runner']);
  await closeSwitcherTab('Gate Legion');
  expect(activeTabLabel()).toBe('Sky Runner');
  await settlePersistence();
  expect(viewerPane()).toBeTruthy();
  expect(activeTabLabel()).toBe('Sky Runner');
  await openTabSwitcher();
  expect(switchTabTitles()).toEqual(['Sky Runner']);
  await closeTabSwitcher();
  expect(gameFrame('Sky Runner')).toBeTruthy();
  // The replayed game stays in the conversation; only its presentation was dismissed.
  expect([...currentChat.artifacts.map(item => item.id)].sort()).toEqual(['game:gate-legion', 'game:sky-runner']);

  // 6. Closing the whole viewer during an already-persisted replay keeps it closed as well.
  await playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(gameFrame('Sky Runner')).toBeTruthy(), { timeout: 5000 });
  await act(async () => viewerPane()!.querySelector<HTMLButtonElement>('[aria-label="Close viewer"]')!.click());
  await flush();
  expect(viewerPane()).toBeNull();
  await settlePersistence();
  expect(viewerPane()).toBeNull();

  // 7. Closing the whole viewer during another trial's persistence keeps it closed too.
  await playTemplate('lane-turret', 'Lane Turret');
  await vi.waitFor(() => expect(gameFrame('Lane Turret')).toBeTruthy(), { timeout: 5000 });
  await act(async () => viewerPane()!.querySelector<HTMLButtonElement>('[aria-label="Close viewer"]')!.click());
  await flush();
  expect(viewerPane()).toBeNull();
  await settlePersistence();
  expect(viewerPane()).toBeNull();
  expect(currentChat.artifacts.map(item => item.id)).toEqual(['game:gate-legion', 'game:sky-runner', 'game:lane-turret']);
});

it('keeps the game the player chose when an older trial PATCH resolves or fails after a feed switch or a replay', async () => {
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  onTestFinished(() => vi.unstubAllGlobals());
  clearSuperAgentCache();
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const baseFetch = globalThis.fetch;
  // A game-mode chat without messages keeps the template gallery on screen while an Agent chat is active,
  // so playing a template goes through the chat artifact persistence path.
  let currentChat: SuperAgentChat = {
    ...sampleChat, title: 'Trial play chat', intent: 'game', state: 'idle', approvals: [],
    messages: [], artifacts: [], activeArtifactId: undefined,
  };
  let patchCount = 0;
  // Each held PATCH can settle on demand so the tests control which response lands first.
  const held: Array<{ id: string; setUpdatedAt: number; resolve: () => void; fail: () => void }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'PATCH') {
      const body = JSON.parse(String(init?.body || '{}'));
      const added = body.addArtifact as Partial<SuperAgentArtifact>;
      const artifactId = String(added.id);
      const updatedAt = 4000 + (patchCount += 1);
      return new Promise<Response>(resolve => {
        held.push({
          id: artifactId,
          setUpdatedAt: updatedAt,
          resolve: () => {
            const artifact: SuperAgentArtifact = {
              id: artifactId,
              kind: 'game-project',
              title: added.title ?? '',
              subtitle: added.subtitle,
              ...(added.projectId ? { projectId: added.projectId } : {}),
              scenario: added.scenario,
              revision: added.revision,
              url: added.url,
              createdAt: updatedAt,
              updatedAt,
              presentedAt: updatedAt,
            };
            currentChat = {
              ...currentChat,
              artifacts: [...currentChat.artifacts.filter(item => item.id !== artifact.id), artifact],
              activeArtifactId: artifact.id,
              updatedAt,
            };
            resolve(json({ conversation: currentChat }));
          },
          fail: () => resolve(json({ error: 'Trial persistence failed' }, 500)),
        });
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}`) return json({ conversation: currentChat });
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace active chatId={CHAT_ID} requestedMode="game" onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const viewerPane = () => container.querySelector('.om-sa-viewer-slot');
  const feedStageGameId = () => container.querySelector('[data-game-feed-stage]')?.getAttribute('data-game-id');
  const activeTabLabel = () => viewerPane()?.querySelector('.om-sa-game-target-label')?.textContent;
  const openTabSwitcher = async () => {
    await act(async () => viewerPane()!.querySelector<HTMLButtonElement>('.om-sa-game-target-trigger')!.click());
    await flush();
    expect(document.querySelector('.om-sa-game-switcher-popover')).toBeTruthy();
  };
  const switchTabTitles = () => [...document.querySelectorAll('.om-sa-game-tab-text strong')].map(tab => tab.textContent);
  const closeTabSwitcher = async () => {
    await act(async () => document.body.click());
    await flush();
  };
  const playTemplate = async (gameId: string, query: string) => {
    const search = container.querySelector<HTMLInputElement>('.om-sa-game-search input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, query);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    const cover = container.querySelector<HTMLButtonElement>(`.om-sa-game-tile[data-game-preview-id="${gameId}"] .om-sa-game-tile-cover`)!;
    expect(cover).toBeTruthy();
    await act(async () => cover.click());
    await flush();
  };
  const nextFeedGame = async () => {
    const next = viewerPane()!.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Next game"]')!;
    expect(next).toBeTruthy();
    await act(async () => next.click());
    await flush();
  };
  const takeHeldPatch = () => {
    expect(held.length).toBeGreaterThan(0);
    return held.shift()!;
  };
  const settle = async (entry: { resolve: () => void; fail: () => void }, outcome: 'resolve' | 'fail') => {
    await act(async () => { entry[outcome](); await Promise.resolve(); });
    await flush();
  };

  // 1. Play a leaderboard/template game, then press Next game before its persistence lands. The resolving
  //    snapshot still sets that artifact active, so it must merge into the chat without taking the viewer back.
  await playTemplate('gate-legion', 'Gate Legion');
  await vi.waitFor(() => expect(feedStageGameId()).toBe('gate-legion'), { timeout: 5000 });
  const gateLegionPatch = takeHeldPatch();
  expect(gateLegionPatch.id).toBe('game:gate-legion');
  await nextFeedGame();
  const switchedGameId = feedStageGameId();
  expect(switchedGameId).toBeTruthy();
  expect(switchedGameId).not.toBe('gate-legion');
  const switchedTabLabel = activeTabLabel();
  await settle(gateLegionPatch, 'resolve');
  // The feed game the player chose stays on screen and keeps the tab.
  expect(feedStageGameId()).toBe(switchedGameId);
  expect(activeTabLabel()).toBe(switchedTabLabel);
  expect(viewerPane()).toBeTruthy();
  // The artifact is persisted in the conversation; only its presentation was superseded.
  expect(currentChat.artifacts.map(item => item.id)).toContain('game:gate-legion');
  await openTabSwitcher();
  expect(switchTabTitles()).not.toContain('Gate Legion');
  await closeTabSwitcher();

  // 2. Replay the same game before the first PATCH resolves, then fail the older one. Its rollback must not
  //    delete the preview entry and tab the newer attempt still owns.
  await playTemplate('sky-runner', 'Sky Runner');
  await vi.waitFor(() => expect(feedStageGameId()).toBe('sky-runner'), { timeout: 5000 });
  const olderSkyRunnerPatch = takeHeldPatch();
  expect(olderSkyRunnerPatch.id).toBe('game:sky-runner');
  await playTemplate('sky-runner', 'Sky Runner');
  const newerSkyRunnerPatch = takeHeldPatch();
  expect(newerSkyRunnerPatch.id).toBe('game:sky-runner');
  await settle(olderSkyRunnerPatch, 'fail');
  expect(activeTabLabel()).toBe('Sky Runner');
  expect(feedStageGameId()).toBe('sky-runner');
  expect(viewerPane()).toBeTruthy();
  await openTabSwitcher();
  expect(switchTabTitles()).toContain('Sky Runner');
  await closeTabSwitcher();
  await settle(newerSkyRunnerPatch, 'resolve');
  expect(activeTabLabel()).toBe('Sky Runner');
  expect(feedStageGameId()).toBe('sky-runner');

  // 3. A stale failure for a game the player already left behind must not disturb the current feed game,
  //    and must not resurrect the tab that the feed switch replaced.
  await playTemplate('lane-turret', 'Lane Turret');
  await vi.waitFor(() => expect(feedStageGameId()).toBe('lane-turret'), { timeout: 5000 });
  const laneTurretPatch = takeHeldPatch();
  expect(laneTurretPatch.id).toBe('game:lane-turret');
  await nextFeedGame();
  const afterSwitchGameId = feedStageGameId();
  expect(afterSwitchGameId).toBeTruthy();
  expect(afterSwitchGameId).not.toBe('lane-turret');
  const afterSwitchTabLabel = activeTabLabel();
  await settle(laneTurretPatch, 'fail');
  expect(feedStageGameId()).toBe(afterSwitchGameId);
  expect(activeTabLabel()).toBe(afterSwitchTabLabel);
  expect(viewerPane()).toBeTruthy();
  await openTabSwitcher();
  expect(switchTabTitles()).not.toContain('Lane Turret');
  await closeTabSwitcher();
  expect(held).toHaveLength(0);
});

it('supports web preview device toolbar, browser options menu, and visual element annotation into composer', async () => {
  const WEB_CHAT_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const webChat: SuperAgentChat = {
    id: WEB_CHAT_ID,
    title: 'Local Vite Preview',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'coding',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [],
    artifacts: [
      {
        id: 'web-local-1',
        kind: 'web',
        title: 'localhost:5173',
        subtitle: 'Local dev server',
        url: 'http://localhost:5173/',
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
    activeArtifactId: 'web-local-1',
    approvals: [],
  };

  let lastTurnBody: any = null;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['low', 'medium', 'high'] }],
          },
        ],
      });
    }
    if (url.includes('/settings/runtimes')) return json({ runtimes: [] });
    if (url.includes(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats`) return json({ conversations: [{ ...webChat }] });
    if (url === `${SUPER_AGENT_API}/chats/${WEB_CHAT_ID}`) return json({ conversation: webChat });
    if (url === `${SUPER_AGENT_API}/chats/${WEB_CHAT_ID}/annotations` && init?.method === 'POST') {
      return json({
        id: 'shot-1',
        screenshotUrl: `/motion-api/super-agent/chats/${WEB_CHAT_ID}/annotations/shot-1.png`,
        screenshotPath: '/tmp/shot-1.png',
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${WEB_CHAT_ID}/turn` && init?.method === 'POST') {
      lastTurnBody = init.body ? JSON.parse(String(init.body)) : null;
      return json({ conversation: webChat });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={WEB_CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  expect(viewerToggle).toBeTruthy();
  await act(async () => viewerToggle.click());
  for (let i = 0; i < 30 && !document.querySelector('.om-sa-viewer'); i++) {
    await flush();
  }

  const viewer = document.querySelector('.om-sa-viewer')!;
  expect(viewer).toBeTruthy();
  for (let i = 0; i < 20 && !viewer.querySelector('[data-testid="mock-web-browser"]'); i++) {
    await flush();
  }
  expect(viewer.querySelector('[data-testid="mock-web-browser"]')).toBeTruthy();

  // Live WebBrowser title updates the tab title and Web tabs avoid duplicating External Link in toolbar
  await vi.waitFor(async () => {
    await flush();
    expect(viewer.querySelector('.om-sa-viewer-tab-btn')?.textContent).toContain('Local App');
  }, { timeout: 3000 });
  expect(viewer.querySelector('.om-sa-context-actions a[aria-label="Open in external browser"]')).toBeNull();

  // Open Viewport presets dropdown and switch to Mobile preset
  const deviceBtn = viewer.querySelector('button[aria-label="Viewport presets"]') as HTMLButtonElement;
  expect(deviceBtn).toBeTruthy();
  await act(async () => deviceBtn.click());
  await flush();
  expect(viewer.querySelector('.om-sa-device-bar')).toBeNull();
  const mobilePreset = [...document.querySelectorAll('.om-sa-device-menu-item')].find(b => b.textContent?.includes('Mobile')) as HTMLButtonElement;
  expect(mobilePreset).toBeTruthy();
  await act(async () => mobilePreset.click());
  await flush();
  expect(viewer.querySelector('.om-sa-web-stage-main')?.getAttribute('data-framed')).toBe('true');
  // Re-open dropdown to verify active mobile dimensions and Rotate viewport option
  await act(async () => deviceBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-device-menu')?.textContent).toContain('390 × 844');
  expect(document.querySelector('.om-sa-device-menu')?.textContent).toContain('Rotate viewport');
  await act(async () => deviceBtn.click());
  await flush();

  // Open Browser options menu and inspect items (including Open in new window)
  const menuBtn = viewer.querySelector('button[aria-label="Browser options"]') as HTMLButtonElement;
  expect(menuBtn).toBeTruthy();
  await act(async () => menuBtn.click());
  await flush();
  const menu = document.querySelector('.om-sa-browser-menu')!;
  expect(menu).toBeTruthy();
  expect(menu.parentElement?.matches('[data-menu-panel].motion-positioned-menu')).toBe(true);
  expect(menu.matches('[data-menu-panel]')).toBe(false);
  expect(menu.textContent).toContain('Hard reload');
  expect(menu.textContent).toContain('Appearance');
  expect(menu.textContent).toContain('Clear cookies');
  expect(menu.textContent).toContain('Clear cache');
  expect(menu.textContent).toContain('Open external');
  await act(async () => menuBtn.click());
  await flush();

  // Activate annotation overlay
  const annotBtn = viewer.querySelector('button[aria-label="Annotate elements, regions, and drawings"]') as HTMLButtonElement;
  expect(annotBtn).toBeTruthy();
  await act(async () => annotBtn.click());
  await flush();

  const overlay = viewer.querySelector('.om-sa-annot-layer')!;
  expect(overlay).toBeTruthy();
  expect(overlay.textContent).toContain('Select');
  expect(overlay.textContent).toContain('Region');
  expect(overlay.textContent).toContain('Draw');
  expect(overlay.textContent).toContain('Erase');

  // Mock layout geometry for element picking on the overlay
  const img = viewer.querySelector('[data-testid="mock-web-browser"] img') as HTMLElement;
  const layerEl = overlay as HTMLElement;
  img.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
  layerEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });

  const backdrop = overlay.querySelector('.om-sa-annot-backdrop') as HTMLElement;
  await act(async () => {
    backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 60, clientY: 60 }));
    backdrop.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: 60, clientY: 60 }));
  });
  await flush();
  await flush();

  const noteInput = viewer.querySelector('.om-sa-annot-input') as HTMLInputElement;
  expect(noteInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(noteInput, 'Make button rounded');
    noteInput.dispatchEvent(new Event('input', { bubbles: true }));
    noteInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const attachBtn = viewer.querySelector('.om-sa-annot-attach-btn') as HTMLButtonElement;
  expect(attachBtn).toBeTruthy();
  await act(async () => attachBtn.click());
  await flush();
  await flush();

  // Verify annotation chip attached in composer, click opens preview Popover, and send button enabled without textarea text
  const chip = document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]');
  expect(chip).toBeTruthy();
  expect(chip?.textContent).toContain('Make button rounded');

  const chipTrigger = chip!.querySelector('.om-sa-chip-main') as HTMLButtonElement;
  expect(chipTrigger).toBeTruthy();
  await act(async () => chipTrigger.click());
  await flush();
  const previewPopover = document.querySelector('.om-sa-annot-preview-popover');
  expect(previewPopover).toBeTruthy();
  expect(previewPopover?.querySelector('img.om-sa-annot-preview-img')).toBeTruthy();
  expect(previewPopover?.textContent).toContain('#hero-btn');
  const previewJumpBtn = [...previewPopover!.querySelectorAll('button')].find(b => b.textContent?.includes('Preview')) as HTMLButtonElement;
  expect(previewJumpBtn).toBeTruthy();
  await act(async () => previewJumpBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-annot-preview-popover')).toBeNull();
  expect(document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]')).toBeTruthy();

  const sendBtn = document.querySelector('.om-sa-send-btn') as HTMLButtonElement;
  expect(sendBtn).toBeTruthy();
  expect(sendBtn.disabled).toBe(false);
  await act(async () => sendBtn.click());
  await flush();
  await flush();

  expect(lastTurnBody).toBeTruthy();
  expect(lastTurnBody.attachments?.[0]?.kind).toBe('browser-annotation');
  expect(lastTurnBody.attachments?.[0]?.annotation?.element?.selector).toBe('#hero-btn');
  expect(lastTurnBody.attachments?.[0]?.annotation?.comment).toBe('Make button rounded');
});

it('keeps multiplayer games playable in the catalog and only scaffolds single-player or playable ad games', async () => {
  const GAME_CHAT_ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  const CREATED_GAME_ID = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  let createGameBody: any = null;
  let createChatBody: any = null;
  let turnBody: any = null;

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  const createdChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Neon Arena',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.includes('/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }],
          },
        ],
      });
    }
    if (url.includes('/motion-api/agent-runtimes')) {
      return json({
        runtimes: [
          {
            id: 'local-direct',
            kind: 'local-direct',
            name: 'This computer',
            status: 'online',
            agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
            runnableAgentIds: ['codex'],
          },
        ],
      });
    }
    if (url.includes(`${SUPER_AGENT_API}/resources`)) {
      return json({ counts: { assets: 0, brandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, motionProjects: 0, designProjects: 0, gameProjects: 0 }, items: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') return json({ conversations: [] });
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      createChatBody = JSON.parse(String(init?.body ?? '{}'));
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/turn` && method === 'POST') {
      turnBody = JSON.parse(String(init?.body ?? '{}'));
      return json({ conversation: { ...createdChat, state: 'running' } });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}`) return json({ conversation: createdChat });
    if (url.endsWith('/motion-api/games') && method === 'GET') {
      const template = { ...communityGames[0], external: undefined, cover: null, source: 'template', playUrl: '/api/games/example/play/index.html' };
      return json({ games: [
        { ...template, id: 'legacy-arena', title: 'Legacy Arena', multiplayer: true, maxPlayers: 4 },
        ...Array.from({ length: 26 }, (_, i) => ({ ...template, id: `example-${i}`, title: `Example ${i + 1}` })),
      ] });
    }
    if (url.endsWith('/motion-api/games') && method === 'POST') {
      createGameBody = JSON.parse(String(init?.body ?? '{}'));
      return json({
        game: {
          id: CREATED_GAME_ID,
          title: 'Neon Arena',
          description: createGameBody.prompt,
          genre: createGameBody.genre ?? 'shooter',
          style: createGameBody.style ?? null,
          setting: createGameBody.setting ?? null,
          multiplayer: Boolean(createGameBody.multiplayer),
          maxPlayers: createGameBody.multiplayer ? 4 : 1,
          orientation: createGameBody.orientation ?? 'landscape',
          playableAd: createGameBody.playableAd,
          status: 'draft',
          cover: null,
          playUrl: `/api/games/${CREATED_GAME_ID}/play/index.html`,
          plays: 0,
          likes: 0,
          dislikes: 0,
          reaction: 0,
          favorite: false,
          source: 'mine',
          remixOf: null,
          controls: '',
          createdAt: '2026-11-22T00:00:00.000Z',
          updatedAt: '2026-11-22T00:00:00.000Z',
        },
        agentInstruction: 'Use openmotion_game_* tools to build Neon Arena.',
      });
    }
    return json({});
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenGameStudio={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    // Enter Game Studio mode inside Super Agent
    const gameStarter = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('Build a game'))!;
    expect(gameStarter).toBeTruthy();
    await act(async () => gameStarter.click());
    await flush();

    // The landing has a model picker in its composer. The conversation toolbar appears when there is a task.
    expect(container.querySelector('.om-sa-stream-head')).toBeNull();
    expect(container.querySelector('.om-sa-composer .om-sa-model-trigger')).toBeTruthy();
    expect(container.querySelector('.om-sa-mode-hero-copy h2')?.textContent).toBe('Build games. Turn play into pay.');
    expect(container.querySelector('.om-sa-mode-hero-copy p')).toBeNull();
    const genreCards = [...container.querySelectorAll('.om-sa-game-genre-card')];
    expect(genreCards.length).toBe(7);
    expect(genreCards.map(card => card.textContent?.trim())).toContain('Strategy');
    expect(genreCards.map(card => card.textContent?.trim())).toContain('Visual novel');
    expect(genreCards.map(card => card.textContent?.trim())).not.toContain('Story');
    expect(container.querySelector('.om-sa-game-genre-strip')?.textContent).not.toContain('Playable ad');
    expect(container.querySelectorAll('.om-sa-game-showcase-card').length).toBeGreaterThan(0);

    const filters = container.querySelector('.om-sa-showcase-tabs')!;
    const gameTab = [...filters.querySelectorAll('button')].find(tab => tab.querySelector('span')?.textContent === 'All')!;
    expect([...filters.querySelectorAll('button')].find(tab => tab.textContent?.includes('Brand Kits'))).toBeUndefined();
    const gameCount = Number(gameTab.querySelector('.om-sa-tab-count')?.textContent);
    expect(container.querySelector('.om-sa-showcase-bar .om-sa-showcase-more')).toBeNull();
    expect(container.querySelector('.om-sa-showcase-bar .om-sa-game-bar-controls .om-sa-game-search')).toBeTruthy();
    expect(container.querySelector('.om-sa-showcase-bar .om-sa-game-bar-controls .om-sa-game-sort')).toBeTruthy();
    expect(container.querySelectorAll('.om-sa-game-showcase-card').length).toBeLessThan(gameCount);
    while (container.querySelector<HTMLButtonElement>('.om-sa-load-more-btn')) {
      const loadMore = container.querySelector<HTMLButtonElement>('.om-sa-load-more-btn')!;
      await act(async () => loadMore.click());
    }
    expect(container.querySelectorAll('.om-sa-game-showcase-card')).toHaveLength(gameCount);
    const legacyCard = container.querySelector('[aria-label="Try game: Legacy Arena"]')?.closest('article');
    expect(legacyCard).toBeTruthy();
    expect(legacyCard?.querySelector('.om-sa-game-tile-remix')).toBeNull();
    expect(container.querySelector('.om-sa-mode-ideas')).toBeNull();
    const composer = getComposerEditor(container);
    const composerGroup = container.querySelector('.om-sa-mode-composer-group')!;
    const composerSlot = composerGroup.querySelector<HTMLElement>('.om-sa-dock-slot')!;
    expect(composerGroup.previousElementSibling?.classList.contains('om-sa-mode-hero')).toBe(true);
    expect(composerGroup.nextElementSibling?.classList.contains('om-sa-showcase-panel')).toBe(true);
    expect(composerSlot.dataset.position).toBe('inline');
    expect(composerSlot.contains(composer)).toBe(true);
    expect(container.querySelector('.om-sa-stream > .om-sa-composer-placement')).toBeNull();

    const topBar = container.querySelector('.om-sa-composer-top-bar')!;
    const scroller = container.querySelector<HTMLElement>('.om-sa-messages')!;
    const heroTitle = container.querySelector('.om-sa-mode-hero-copy')!;
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 800, 600));
    vi.spyOn(heroTitle, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 280 - scroller.scrollTop, 800, 40));
    const scrollToSpy = vi.fn(({ top }: ScrollToOptions) => { scroller.scrollTop = top ?? 0; });
    scroller.scrollTo = scrollToSpy;
    const shooterBadge = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-game-genre-card')]
      .find(card => card.textContent?.includes('Shooter'))!;
    const genrePicker = topBar.querySelector<HTMLButtonElement>('.om-sa-composer-top-pill')!;
    expect(genrePicker.textContent).toBe('Genre');
    await act(async () => {
      shooterBadge.click();
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    });
    expect(shooterBadge.getAttribute('aria-pressed')).toBe('true');
    // Picking a genre figure only sets the brief's genre: the template list and scroll position stay put.
    expect(filters.querySelector('[aria-selected="true"]')).toBe(gameTab);
    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(genrePicker.textContent).toBe('Shooter');
    const shooterFigure = shooterBadge.querySelector('img')?.getAttribute('src');
    expect(shooterFigure).toBeTruthy();
    expect(genrePicker.querySelector('img')?.getAttribute('src')).toBe(shooterFigure);
    expect(composerSlot.dataset.position).toBe('inline');
    expect(composer.textContent).toBe('A wave shooter where you defend a space station');
    expect(composer.getAttribute('data-placeholder')).toBe('Describe the game you want to make');

    const adTab = [...filters.querySelectorAll<HTMLButtonElement>('button')]
      .find(tab => tab.textContent?.startsWith('Playable ad'))!;
    const selectedShortcuts = () => container.querySelectorAll('.om-sa-game-genre-card[aria-pressed="true"]');
    // The money-making game option is picked in the hero switch, not the composer toolbar.
    expect(topBar.querySelector('[role="switch"]')).toBeNull();
    const [adSwitch, aaaSwitch] = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-sa-game-mode-option'));
    const orientationTrigger = topBar.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
    const orientationRatio = () => orientationTrigger.querySelector('[data-ratio]')?.getAttribute('data-ratio');
    expect(adSwitch.getAttribute('aria-checked')).toBe('true');
    await act(async () => adTab.click());
    expect([...selectedShortcuts()]).toEqual([shooterBadge]);
    expect(filters.querySelector('[aria-selected="true"]')?.textContent).toContain('Playable ad');
    expect(container.querySelectorAll('.om-sa-game-showcase-card[data-orientation="landscape"]')).toHaveLength(0);
    expect(orientationRatio()).toBe('9:16');
    expect(adSwitch.getAttribute('aria-checked')).toBe('true');

    await act(async () => genrePicker.click());
    const genreChoices = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-art-option')];
    expect(genreChoices.map(choice => choice.textContent)).toEqual(genreCards.map(card => card.textContent));
    const racing = genreChoices.find(choice => choice.textContent === 'Racing')!;
    await act(async () => racing.click());
    expect(genrePicker.textContent).toBe('Racing');
    expect([...selectedShortcuts()].map(card => card.textContent)).toEqual(['Racing']);
    await act(async () => genrePicker.click());
    const clearGenre = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')].find(btn => btn.textContent === 'Any genre')!;
    await act(async () => clearGenre.click());
    expect([...selectedShortcuts()]).toEqual([]);
    expect(genrePicker.textContent).toBe('Genre');
    await act(async () => shooterBadge.click());
    expect(shooterBadge.getAttribute('aria-pressed')).toBe('true');
    await act(async () => shooterBadge.click());
    expect(shooterBadge.getAttribute('aria-pressed')).toBe('false');
    expect(filters.querySelector('[aria-selected="true"]')?.textContent).toContain('Playable ad');
    expect(composer.textContent).toBe('');

    expect(topBar).toBeTruthy();
    expect(topBar.parentElement).toBe(composer.closest('.om-sa-composer'));
    expect(topBar.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(genrePicker.textContent).toBe('Genre');
    expect(topBar.textContent).not.toContain('Shooter');
    expect(topBar.textContent).toContain('Art style');
    expect(topBar.textContent).toContain('Setting');
    expect(orientationTrigger.textContent).toBe('Portrait');

    // Open Art style popover and pick Pixel art
    const styleTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Art style')) as HTMLButtonElement;
    await act(async () => styleTrigger.click());
    await flush();
    const pixelOption = [...document.querySelectorAll('.om-sa-game-art-option')].find(b => b.textContent?.includes('Pixel art')) as HTMLButtonElement;
    expect(pixelOption).toBeTruthy();
    await act(async () => pixelOption.click());
    await flush();

    const worldSettingTrigger = [...topBar.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Setting')!;
    await act(async () => worldSettingTrigger.click());
    await flush();
    const worldSettingList = document.querySelector('[role="group"][aria-label="Setting"][data-layout="list"]')!;
    const worldSettingOptions = [...worldSettingList.querySelectorAll<HTMLButtonElement>('button')];
    expect(worldSettingOptions.map(button => button.textContent)).toEqual([
      'Medieval castle', 'Cyberpunk city', 'Retro arcade', 'Modern city', 'Deep space', 'Enchanted forest',
    ]);
    await act(async () => worldSettingOptions[1].click());
    await flush();
    expect(worldSettingTrigger.textContent).toBe('Cyberpunk city');
    expect(styleTrigger.textContent).toBe('Pixel art');

    const layoutOption = (title: string) => [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')]
      .find(option => option.querySelector('strong')?.textContent === title)!;
    const chooseLayout = async (title: string) => {
      await act(async () => orientationTrigger.click());
      await flush();
      await act(async () => layoutOption(title).click());
      await flush();
    };

    // Money-making games default to portrait and stay in the same mode when the layout changes.
    expect(orientationRatio()).toBe('9:16');
    await chooseLayout('Landscape');
    expect(orientationRatio()).toBe('16:9');
    expect(orientationTrigger.textContent).toBe('Landscape');
    expect(adSwitch.getAttribute('aria-checked')).toBe('true');
    await act(async () => orientationTrigger.click());
    await flush();
    const resetLayout = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')].find(button => button.textContent === 'Reset')!;
    await act(async () => resetLayout.click());
    await flush();
    expect(orientationRatio()).toBe('9:16');
    expect(adSwitch.getAttribute('aria-checked')).toBe('true');

    // Viral games still allow both layouts and an unspecified layout.
    await act(async () => aaaSwitch.click());
    await flush();
    expect(orientationTrigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(orientationTrigger.hasAttribute('data-active')).toBe(false);
    expect(orientationRatio()).toBe('16:9');
    expect(orientationTrigger.textContent).toBe('Landscape');
    await act(async () => orientationTrigger.click());
    await flush();
    const portraitOption = [...document.querySelectorAll('.om-sa-game-choice-row')].find(b => b.textContent?.includes('Portrait')) as HTMLButtonElement;
    expect(portraitOption).toBeTruthy();
    expect(portraitOption.textContent).toContain('9:16');
    await act(async () => portraitOption.click());
    await flush();
    expect(orientationRatio()).toBe('9:16');
    expect(orientationTrigger.textContent).toBe('Portrait');
    expect(orientationTrigger.hasAttribute('data-active')).toBe(true);
    expect(aaaSwitch.getAttribute('aria-checked')).toBe('true');

    // Select Landscape -> also highlighted as active; clicking Any screen layout clears back to unselected neutral state.
    await chooseLayout('Landscape');
    expect(orientationRatio()).toBe('16:9');
    expect(orientationTrigger.hasAttribute('data-active')).toBe(true);
    expect(aaaSwitch.getAttribute('aria-checked')).toBe('true');

    await act(async () => orientationTrigger.click());
    await flush();
    const clearLayoutBtn = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')].find(b => b.textContent?.includes('Any screen layout'))!;
    expect(clearLayoutBtn).toBeTruthy();
    await act(async () => clearLayoutBtn.click());
    await flush();
    expect(orientationRatio()).toBe('16:9');
    expect(orientationTrigger.hasAttribute('data-active')).toBe(false);

    // The hero switch turns the money-making game option on and off.
    await act(async () => adSwitch.click());
    await flush();
    expect(orientationRatio()).toBe('9:16');
    expect(adSwitch.getAttribute('aria-checked')).toBe('true');
    // Switching the hero mode leaves the template list on the tab the user picked.
    expect(adTab.getAttribute('aria-selected')).toBe('true');
    await act(async () => aaaSwitch.click());
    await flush();
    expect(orientationRatio()).toBe('16:9');
    expect(adSwitch.getAttribute('aria-checked')).toBe('false');

    await typeInComposer(composer, 'Pixel shooter in space', { clear: true });
    await act(async () => shooterBadge.click());
    expect(composer.textContent).toBe('Pixel shooter in space');
    await act(async () => adSwitch.click());
    await act(async () => adTab.click());
    expect(adSwitch.getAttribute('aria-checked')).toBe('true');
    await chooseLayout('Landscape');
    expect(orientationRatio()).toBe('16:9');
    expect(adSwitch.getAttribute('aria-checked')).toBe('true');
    expect([...selectedShortcuts()]).toEqual([shooterBadge]);
    expect(composer.textContent).toBe('Pixel shooter in space');

    // Send the edited brief and start the Super Agent game turn.
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
    vi.spyOn(composerSlot, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - scroller.scrollTop, 700, 150));
    await act(async () => {
      scroller.scrollTop = 350;
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(composerSlot.dataset.position).toBe('compact');
    const summary = composerSlot.querySelector<HTMLButtonElement>('.om-sa-dock-summary')!;
    expect(summary.textContent).toBe('Pixel shooter in space');
    await act(async () => summary.click());
    expect(composerSlot.dataset.position).toBe('expanded');
    await act(async () => {
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(composerSlot.dataset.position).toBe('inline');
    expect(getComposerEditor(composerSlot)).toBe(composer);
    expect(composer.textContent).toBe('Pixel shooter in space');

    const sendBtn = container.querySelector('.om-sa-send-btn') as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => sendBtn.click());
    await flush();

    // Blank Turn-1 prompts without a selected template delegate project creation to the Agent so Q&A creates zero orphan drafts.
    expect(createGameBody).toBeNull();
    expect(createChatBody?.intent).toBe('game');
    expect(turnBody?.mode).toBe('game');
    expect(turnBody?.attachments?.some((att: any) => att.kind === 'game-project')).toBeFalsy();
    expect(turnBody?.text).toBe('Pixel shooter in space');
    expect(turnBody?.hiddenInstructions).toContain('Mode: Game Studio');
    expect(turnBody?.hiddenInstructions).toContain('Genre: Shooter');
    expect(turnBody?.hiddenInstructions).toContain('Style: Pixel art');
    expect(turnBody?.hiddenInstructions).toContain('opendesign_present');
    expect(turnBody?.hiddenInstructions).toContain('goal=publishable mini-game with monetization potential');
    expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toEqual([
      'Game',
      'Shooter',
      'Pixel art',
      'Cyberpunk city',
      '16:9',
      'Single player',
    ]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('supports unified Phase 2 Game preview console drawer ("Fix with Agent"), element picking, and Draw strokes', async () => {
  const GAME_CHAT_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
  const GAME_ID = '11111111-1111-1111-1111-111111111111';
  const gameChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Orbit Defender',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [],
    artifacts: [
      {
        id: `game:${GAME_ID}`,
        kind: 'game-project',
        title: 'Orbit Defender',
        subtitle: 'shooter · Game Studio',
        projectId: GAME_ID,
        scenario: 'landscape',
        revision: '1',
        url: `/motion-api/games/${GAME_ID}/play/index.html`,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
    activeArtifactId: `game:${GAME_ID}`,
    approvals: [],
  };

  const turns: any[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }],
          },
        ],
      });
    }
    if (url.includes('/settings/runtimes')) return json({ runtimes: [] });
    if (url.includes(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats`) return json({ conversations: [{ ...gameChat }] });
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}`) return json({ conversation: gameChat });
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/annotations` && init?.method === 'POST') {
      return json({
        id: 'game-shot-1',
        screenshotUrl: `/motion-api/super-agent/chats/${GAME_CHAT_ID}/annotations/game-shot-1.png`,
        screenshotPath: '/tmp/game-shot-1.png',
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/preview-snapshot` && init?.method === 'POST') {
      return json({
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        mimeType: 'image/png',
        width: 800,
        height: 600,
        pageUrl: `/motion-api/games/${GAME_ID}/play/index.html`,
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}/turn` && init?.method === 'POST') {
      turns.push(init.body ? JSON.parse(String(init.body)) : null);
      return json({ conversation: gameChat });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={GAME_CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenGameStudio={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  await act(async () => viewerToggle.click());
  for (let i = 0; i < 30 && !document.querySelector('.om-sa-viewer iframe'); i++) {
    await flush();
  }

  const viewer = document.querySelector('.om-sa-viewer')!;
  const iframe = viewer.querySelector('iframe') as HTMLIFrameElement;
  expect(iframe).toBeTruthy();
  const bridgeToken = new URL(iframe.getAttribute('src')!, 'http://localhost').searchParams.get('omBridge')!;
  expect(bridgeToken).toBeTruthy();

  expect(viewer.querySelector('.om-sa-game-runtime-errors')).toBeNull();
  // A warning from the sandbox stays in the console. An error gets a toolbar action.
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'om:preview-console', token: bridgeToken, level: 'warn', text: 'Low FPS warning', timestamp: 1 },
    }));
  });
  expect(viewer.querySelector('.om-sa-game-runtime-errors')).toBeNull();
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'om:preview-console', token: bridgeToken, level: 'error', text: 'ReferenceError: boss is undefined', timestamp: 2 },
    }));
  });
  const consoleBtn = viewer.querySelector<HTMLButtonElement>('.om-sa-game-runtime-errors')!;
  expect(consoleBtn.getAttribute('aria-label')).toBe('1 runtime error');
  const publishButton = viewer.querySelector<HTMLButtonElement>('.om-sa-publish-trigger')!;
  expect(consoleBtn.parentElement?.nextElementSibling).toBe(publishButton);
  expect(viewer.querySelector('.om-sa-console-drawer')).toBeNull();
  await act(async () => publishButton.click());
  expect(publishButton.getAttribute('aria-pressed')).toBe('true');
  await act(async () => consoleBtn.click());
  expect(publishButton.getAttribute('aria-pressed')).toBe('false');
  const drawer = viewer.querySelector('.om-sa-console-drawer')!;
  expect(drawer.querySelector('.om-sa-console-filter-btn[data-active]')?.textContent).toBe('Errors');
  expect(drawer.textContent).toContain('ReferenceError: boss is undefined');
  expect(drawer.textContent).not.toContain('Low FPS warning');

  const fixBtn = [...drawer.querySelectorAll('button')].find(b => b.textContent?.includes('Fix with Agent')) as HTMLButtonElement;
  await act(async () => fixBtn.click());
  await flush();
  expect(turns.length).toBe(1);
  expect(turns[0].attachments?.[0]?.annotation?.mode).toBe('console');
  expect(turns[0].attachments?.[0]?.annotation?.consoleErrors?.[0]).toContain('boss is undefined');
  const clearBtn = Array.from(drawer.querySelectorAll('button')).find(b => b.textContent === 'Clear')!;
  await act(async () => clearBtn.click());
  expect(viewer.querySelector('.om-sa-game-runtime-errors')).toBeNull();

  // Toggle Annotate -> verify Select (picked via bridge) and Draw freehand stroke
  const annotBtn = viewer.querySelector<HTMLButtonElement>('button[aria-label="Annotate"]')!;
  await act(async () => annotBtn.click());
  await flush();

  const overlay = viewer.querySelector('.om-sa-annot-layer') as HTMLElement;
  expect(overlay.textContent).toContain('Select');
  const frameEl = viewer.querySelector('.om-sa-iframe-frame') as HTMLElement;
  frameEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
  overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'om:preview-pick',
        token: bridgeToken,
        element: {
          tagName: 'canvas',
          selector: '#game-canvas',
          label: 'GameCanvas',
          htmlPreview: '<canvas id="game-canvas"></canvas>',
          styles: { display: 'block' },
          rect: { x: 10, y: 10, width: 300, height: 200 },
          viewport: { width: 800, height: 600 },
        },
        viewport: { width: 800, height: 600 },
        rect: { x: 10, y: 10, width: 300, height: 200 },
      },
    }));
  });
  await flush();
  expect(viewer.querySelector('.om-sa-annot-badge')?.textContent).toContain('#game-canvas');

  // Clear element pin, switch to Draw mode, draw a stroke, and Attach
  const clearDraftBtn = [...overlay.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Clear') as HTMLButtonElement;
  await act(async () => clearDraftBtn.click());
  const drawBtn = [...overlay.querySelectorAll('button')].find(b => b.textContent?.includes('Draw')) as HTMLButtonElement;
  await act(async () => drawBtn.click());
  await flush();

  const backdrop = overlay.querySelector('.om-sa-annot-backdrop') as HTMLElement;
  backdrop.setPointerCapture = vi.fn();

  await act(async () => {
    backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 60 }));
  });
  await act(async () => {
    backdrop.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 120, clientY: 140 }));
  });
  await act(async () => {
    backdrop.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: 120, clientY: 140 }));
  });
  await flush();

  const noteInput = viewer.querySelector('.om-sa-annot-input') as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(noteInput, 'Add explosion glow here');
    noteInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const attachBtn = viewer.querySelector('.om-sa-annot-attach-btn') as HTMLButtonElement;
  await act(async () => attachBtn.click());
  for (let i = 0; i < 80 && !document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]'); i++) {
    await flush();
  }

  const chip = document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]');
  expect(chip?.textContent).toContain('Add explosion glow here');

  const sendBtn = document.querySelector('.om-sa-send-btn') as HTMLButtonElement;
  await act(async () => sendBtn.click());
  await flush();
  expect(turns.length).toBe(2);
  expect(turns[1].attachments?.[0]?.annotation?.mode).toBe('draw');
  expect(turns[1].attachments?.[0]?.annotation?.strokeCount).toBe(1);
  expect(turns[1].attachments?.[0]?.annotation?.strokeBounds).toBeTruthy();

  await act(async () => annotBtn.click());
  const screenshotButton = viewer.querySelector<HTMLButtonElement>(
    '.om-sa-annot-toolbar button[aria-label="Capture screenshot to chat"]',
  )!;
  expect(screenshotButton.textContent).toBe('Screenshot');
  await act(async () => screenshotButton.click());
  for (let i = 0; i < 80 && !document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]'); i++) {
    await flush();
  }
  expect(document.querySelector('.om-sa-composer-chips .om-sa-attachment-chip[data-kind="browser-annotation"]')?.textContent).toContain('Orbit Defender');
  expect(turns).toHaveLength(2);
  await act(async () => sendBtn.click());
  await flush();
  expect(turns[2]?.attachments?.[0]?.annotation?.mode).toBe('screenshot');
  expect(turns[2]?.attachments?.[0]?.annotation?.screenshotUrl).toContain('game-shot-1.png');
});

it.each([
  { title: '3D model catalog', catalogDimension: undefined, suffix: '', filePath: 'assets/fern.glb', locale: 'en' as const },
  { title: 'Game asset catalog', catalogDimension: '2d' as const, suffix: '&dimension=2d&locale=zh-CN', filePath: 'assets/fern.png', locale: 'zh-CN' as const },
])('opens an Agent catalog named $title, fills the draft and returns from the acquired $filePath', async ({ title, catalogDimension, suffix, filePath, locale }) => {
  await ensureLocaleLoaded(locale);
  const zh = locale === 'zh-CN';
  const expandViewer = zh ? '最大化查看器' : 'Expand viewer';
  const chatId = 'efefefef-aaaa-bbbb-cccc-222222222222';
  const catalog: SuperAgentArtifact = { id: 'model-catalog', kind: 'model-catalog', title, catalogDimension, catalogQuery: 'fern', presentedAt: 4000, createdAt: 4000, updatedAt: 4000 };
  const sourceItem = { id: 'kenney:nature-kit', title: 'Nature Kit', provider: 'kenney', sourceUrl: 'https://kenney.nl/assets/nature-kit', license: 'CC0', downloadable: Boolean(catalogDimension) };
  const chat: SuperAgentChat = { ...sampleChat, id: chatId, approvals: [], artifacts: [], messages: [sampleChat.messages[0]], activeArtifactId: undefined };
  const original = globalThis.fetch;
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === `${SUPER_AGENT_API}/chats/${chatId}`) return Response.json({ conversation: chat });
    if (path === `/motion-api/model-catalog/search?q=fern${suffix}`) return Response.json({ models: [{ id: 'fern1', title: 'Fern', provider: 'Library', downloadable: true }, sourceItem] });
    if (path === '/motion-api/model-catalog/acquire' && String(init?.body).includes(sourceItem.id)) return Response.json({}, { status: 503 });
    if (path === '/motion-api/model-catalog/acquire') return Response.json({ artifact: { id: 'model-file', kind: 'workspace-file', title: filePath, filePath, createdAt: 5000, updatedAt: 5000 } });
    return original(input, init);
  });
  globalThis.fetch = fetcher;
  const props = { active: true, chatId, onChatIdChange: vi.fn(), onOpenDesignProject: vi.fn(), onOpenMotionProject: vi.fn(),
    onOpenAsset: vi.fn(), onOpenBrandKit: vi.fn(), onOpenAgentSettings: vi.fn(), onOpenMcp: vi.fn() };
  await act(async () => root.render(<I18nProvider initialLocale={locale}><SuperAgentWorkspace {...props} /></I18nProvider>));
  await flush();
  await act(async () => {
    for (const fn of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) {
      fn({ data: JSON.stringify({ ...chat, activeArtifactId: catalog.id, artifacts: [catalog], updatedAt: 4000,
        messages: [...chat.messages, { id: `presentation:${catalog.id}`, role: 'assistant', status: 'completed', text: '', createdAt: 4000, artifactIds: [catalog.id] }] }) } as MessageEvent);
    }
  });
  await flush();
  expect(container.querySelector('.om-sa-presented-assets .om-sa-link')?.textContent).toBe(zh ? '游戏素材库' : 'Game asset catalog');
  expect(container.innerHTML).not.toContain(title);
  const item = container.querySelectorAll('.om-model-grid li')[1];
  const editor = getComposerEditor();
  if (catalogDimension) {
    await typeInComposer(editor, 'Keep this draft.');
    await act(async () => item.querySelector<HTMLButtonElement>('.om-model-actions button')!.click());
    expect(editor.textContent).toBe('Keep this draft.');
  }
  await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${expandViewer}"]`)!.click());
  expect(container.querySelector('[data-viewer-expanded]')).toBeTruthy();
  const ask = [...item.querySelectorAll('button')].find(button => button.textContent === (zh ? '带入对话使用' : 'Use in chat'))!;
  const requestsBeforeAsk = fetcher.mock.calls.length;
  await act(async () => ask.click());
  expect(getComposerEditor()).toBe(editor);
  expect(editor.getAttribute('contenteditable')).toBe('true');
  expect(document.activeElement).toBe(editor);
  expect(editor.textContent).toContain(sourceItem.title);
  expect(editor.textContent).toContain(sourceItem.sourceUrl);
  expect(editor.textContent).toContain(sourceItem.license);
  expect(editor.textContent).toContain(sourceItem.id);
  expect(editor.textContent).toContain(chatId);
  expect(editor.textContent).not.toContain('openmotion_asset_manage');
  if (catalogDimension) expect(editor.textContent).toMatch(/^Keep this draft\./);
  const inserted = editor.textContent;
  await act(async () => ask.click());
  expect(editor.textContent).toBe(inserted);
  await typeInComposer(editor, ' My edit.');
  expect(editor.textContent).toMatch(/ My edit\.$/);
  expect(fetcher.mock.calls.slice(requestsBeforeAsk).some(([, init]) => init?.method === 'POST')).toBe(false);
  const draftBeforeAcquire = editor.textContent;
  await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${expandViewer}"]`)!.click());
  const requestsBeforeAcquire = fetcher.mock.calls.length;
  await act(async () => container.querySelector<HTMLButtonElement>('.om-model-actions button')!.click());
  expect(fetcher).toHaveBeenCalledWith('/motion-api/model-catalog/acquire', expect.objectContaining({ method: 'POST', body: JSON.stringify({ conversationId: chatId, id: 'fern1' }) }));
  expect(fetcher.mock.calls.slice(requestsBeforeAcquire).filter(([, init]) => init?.method === 'POST').map(([url]) => url))
    .toEqual(['/motion-api/model-catalog/acquire']);
  expect(container.querySelector('.om-model-catalog')).toBeNull();
  expect(container.querySelector('.om-sa-viewer-tabs')?.textContent).toContain(filePath);
  expect(container.querySelector('[data-viewer-expanded]')).toBeNull();
  expect(getComposerEditor()).toBe(editor);
  expect(document.activeElement).toBe(editor);
  expect(editor.textContent?.startsWith(draftBeforeAcquire!)).toBe(true);
  expect(editor.textContent).toContain(zh
    ? `请把刚加入工作区的「Fern」（路径：${filePath}）用到当前游戏里。`
    : `Use “Fern” (${filePath}) that was just added to the workspace in this game.`);
  const backToCatalog = zh ? '返回素材库' : 'Back to asset catalog';
  await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${backToCatalog}"]`)!.click());
  expect(container.querySelector<HTMLInputElement>('.om-model-catalog input')?.value).toBe('fern');
  expect(container.querySelector('.om-model-dimensions [aria-pressed="true"]')?.textContent).toBe(catalogDimension ? '2D' : '3D');
  const draftAfterAcquire = editor.textContent;
  await act(async () => container.querySelector<HTMLButtonElement>('.om-model-actions button')!.click());
  expect(editor.textContent).toBe(draftAfterAcquire);
});

it('opens only explicit media presentations for the selected chat and keeps its live card available after dismissal', async () => {
  const chatId = 'abcdabcd-aaaa-bbbb-cccc-111111111111';
  const image = { ...sampleChat.artifacts[1], presentedAt: 4000, assetPresentationAt: 4000 };
  let current: SuperAgentChat = { ...sampleChat, id: chatId, approvals: [], state: 'running',
    messages: [sampleChat.messages[0]], artifacts: [], activeArtifactId: undefined };
  const original = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init) => String(input) === `${SUPER_AGENT_API}/chats/${chatId}`
    ? Response.json({ conversation: current }) : original(input, init));
  const props = { active: true, chatId, onChatIdChange: vi.fn(), onOpenDesignProject: vi.fn(), onOpenMotionProject: vi.fn(),
    onOpenAsset: vi.fn(), onOpenBrandKit: vi.fn(), onOpenAgentSettings: vi.fn(), onOpenMcp: vi.fn() };
  await act(async () => root.render(<I18nProvider initialLocale="en"><SuperAgentWorkspace {...props} /></I18nProvider>));
  await flush();
  const emit = async (snapshot: SuperAgentChat) => {
    await act(async () => {
      for (const fn of MockEventSource.instances.at(-1)!.listeners.get('chat') ?? []) fn({ data: JSON.stringify(snapshot) } as MessageEvent);
    });
    await flush();
  };
  current = { ...current, activeArtifactId: image.id, artifacts: [image] };
  await emit(current);
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  current = { ...current, messages: [...current.messages, { id: `presentation:${image.id}`, role: 'assistant', text: '', createdAt: 4000, artifactIds: [image.id] }] };
  await emit({ ...current, id: 'different-chat' });
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  await emit(current);
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(image.url);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close viewer"]')!.click());
  await emit({ ...current, artifacts: [{ ...image, presentedAt: 4500 }] });
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-presented-assets .om-sa-link')!.click());
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(image.url);
  await act(async () => root.render(null));
  current = { ...current, artifacts: [{ ...image, presentedAt: 5000, assetPresentationAt: 5000 }], updatedAt: 5000 };
  await act(async () => root.render(<I18nProvider initialLocale="en"><SuperAgentWorkspace {...props} /></I18nProvider>));
  await flush();
  expect(container.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(image.url);
});

it('auto-opens and re-opens the right Artifact Viewer tab whenever a game artifact is presented via presentedAt', async () => {
  const GAME_CHAT_ID = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const GAME_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
  const baseChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Celestial Star Journey',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [
      { id: 'u-1', role: 'user', text: 'Build Celestial Star Journey', createdAt: 1000 },
    ],
    artifacts: [],
    approvals: [],
  };

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/settings/agents')) {
      return json({
        agents: [{ id: 'codex', label: 'Codex', detected: true, binary: '/usr/local/bin/codex', models: [{ id: 'gpt-5', label: 'GPT-5' }] }],
        defaultAgent: 'codex',
      });
    }
    if (url.endsWith('/super-agent/resources')) return json(sampleResources);
    if (url.endsWith('/super-agent/chats')) return json({ conversations: [{ ...baseChat, messageCount: 1, artifactCount: 0 }] });
    if (url.endsWith(`/super-agent/chats/${GAME_CHAT_ID}`)) return json({ conversation: baseChat });
    if (url.includes(`/games/${GAME_ID}/files`)) return json({ files: [{ path: 'index.html', bytes: 64 }] });
    if (url.includes('/api/account')) return json({ signedIn: false });
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={GAME_CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenGameStudio={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  // While building with no ready artifact, the Artifact Viewer stays closed.
  expect(document.querySelector('.om-sa-viewer')).toBeNull();

  const sse = MockEventSource.instances.at(-1)!;
  expect(sse).toBeTruthy();
  const emitChat = async (next: SuperAgentChat) => {
    const listeners = sse.listeners.get('chat') ?? [];
    await act(async () => {
      for (const fn of listeners) {
        fn({ data: JSON.stringify(next) } as MessageEvent);
      }
    });
    await flush();
  };

  // Once the game finishes and calls unified presentation (presentedAt = 5000), viewer auto-opens with the game tab.
  const presentedOnce: SuperAgentChat = {
    ...baseChat,
    state: 'idle',
    updatedAt: 5000,
    activeArtifactId: `game:${GAME_ID}`,
    artifacts: [
      {
        id: `game:${GAME_ID}`,
        kind: 'game-project',
        title: 'Celestial Star Journey',
        subtitle: 'story · Game Studio',
        projectId: GAME_ID,
        scenario: 'landscape',
        revision: 'rev-1',
        url: `/motion-api/games/${GAME_ID}/play/index.html`,
        createdAt: 5000,
        updatedAt: 5000,
        presentedAt: 5000,
      },
    ],
  };
  await emitChat(presentedOnce);

  let viewer = document.querySelector('.om-sa-viewer')!;
  expect(viewer).toBeTruthy();
  let iframe = viewer.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toContain(`/motion-api/games/${GAME_ID}/play/index.html`);
  expect(iframe?.getAttribute('src')).toContain('rev=rev-1');

  // The conversation header toggles the viewer in the split layout.
  const closeBtn = container.querySelector<HTMLButtonElement>('.om-sa-viewer-toggle')!;
  expect(closeBtn).toBeTruthy();
  await act(async () => closeBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-viewer')).toBeNull();

  // Passive revision update mid-turn (presentedAt unchanged) must NOT unexpectedly reopen the closed viewer.
  await emitChat({
    ...presentedOnce,
    state: 'running',
    updatedAt: 6000,
    artifacts: [
      {
        ...presentedOnce.artifacts[0],
        revision: 'rev-2',
        updatedAt: 6000,
      },
    ],
  });
  expect(document.querySelector('.om-sa-viewer')).toBeNull();

  // Explicit presentation / turn-end completion advances presentedAt -> automatically re-opens the side pane with the latest revision.
  await emitChat({
    ...presentedOnce,
    state: 'idle',
    updatedAt: 7000,
    artifacts: [
      {
        ...presentedOnce.artifacts[0],
        revision: 'rev-2',
        updatedAt: 7000,
        presentedAt: 7000,
      },
    ],
  });
  viewer = document.querySelector('.om-sa-viewer')!;
  expect(viewer).toBeTruthy();
  iframe = viewer.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toContain('rev=rev-2');
});

it.each([
  ['New task', '.om-sa-new-chat-btn'],
  ['the Super Agent sidebar title', 'button[aria-label="Super Agent · Back to home"]'],
])('clicking %s resets to a clean Game mode draft without creating a persisted chat until submission', async (_label, selector) => {
  const onChatIdChange = vi.fn();
  const fetchSpy = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
          onChatIdChange={onChatIdChange}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const button = document.querySelector<HTMLButtonElement>(selector)!;
  expect(button).toBeTruthy();

  fetchSpy.mockClear();
  await act(async () => button.click());
  await flush();

  const createCalls = fetchSpy.mock.calls.filter(
    ([input, init]) => String(input) === `${SUPER_AGENT_API}/chats` && init?.method === 'POST',
  );
  expect(createCalls).toHaveLength(0);
  expect(onChatIdChange).toHaveBeenCalledWith(null, false, 'game');
  expect(document.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe('game');
  // Dedicated Game Studio mode omits the redundant cross-studio composer switcher pill.
  expect(document.querySelector('.om-sa-active-mode-pill')).toBeNull();
  expect(document.querySelector('.om-sa-viewer')).toBeNull();
});

it('renders persistent live progress dock, ticking step timers, and Continue recovery card for stopped or failed runs', async () => {
  const onContinue = vi.fn();

  // 1. Live progress dock with determinate plan progress & streaming reasoning/tool timers
  const baseChat: SuperAgentChat = {
    id: CHAT_ID,
    title: 'Build Racing Game Studio Project',
    intent: 'game',
    engine: 'antigravity',
    permissionMode: 'on-request',
    createdAt: Date.now() - 20_000,
    updatedAt: Date.now(),
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  const liveChat: SuperAgentChat = {
    ...baseChat,
    state: 'running',
    updatedAt: Date.now(),
    lastTurnDurationMs: undefined,
    turnActivity: {
      phase: 'thinking',
      label: 'Antigravity',
      startedAt: Date.now() - 12_400,
      updatedAt: Date.now(),
      plan: [
        { content: 'Read workflow guide', status: 'completed' },
        { content: 'Build racing game canvas', status: 'in_progress' },
        { content: 'Verify and present', status: 'pending' },
      ],
    },
    messages: [
      { id: 'u-1', role: 'user', text: 'Build a racing game', createdAt: Date.now() - 15_000 },
      {
        id: 't-1',
        role: 'tool',
        text: 'openmotion_game_write_files',
        createdAt: Date.now() - 4_000,
        toolEvent: {
          callId: 'call-write',
          tool: 'openmotion_game_write_files',
          label: 'Write game files',
          status: 'running',
          category: 'file_write',
          startedAt: Date.now() - 3_200,
        },
      },
      { id: 'r-empty', role: 'reasoning', text: '', status: 'streaming', createdAt: Date.now() - 3_000 },
      {
        id: 'r-1',
        role: 'reasoning',
        text: 'Preparing track physics and HUD...',
        status: 'streaming',
        createdAt: Date.now() - 2_300,
      },
    ],
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <div>
          <ExecutionTimeline
            chat={liveChat}
            busy
            sending={false}
            hideInlineStatus
            engineLabel="Antigravity"
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onCopyText={vi.fn()}
            onApprove={vi.fn()}
            onContinue={onContinue}
          />
          <SuperAgentLiveProgressDock
            chat={liveChat}
            busy
            sending={false}
            engineLabel="Antigravity"
          />
        </div>
      </I18nProvider>,
    );
  });
  await flush();

  const dock = document.querySelector('.om-sa-progress-dock')!;
  expect(dock).toBeTruthy();
  expect(dock.textContent).toContain('Thinking…');
  expect(dock.textContent).toContain('1/3 tasks');
  const progressBar = dock.querySelector('.om-sa-progress-bar') as HTMLElement;
  expect(progressBar.getAttribute('data-determinate')).toBe('true');
  expect(progressBar.style.width).toBe('33%');
  expect(document.querySelector('.om-sa-work-summary-timer')).toBeTruthy();
  expect(document.querySelector('.om-sa-work-summary-label')?.textContent).toMatch(/Working for \d+/);
  // Running creative turns default collapsed; expanding reveals the live reasoning row.
  expect(document.querySelectorAll('.om-sa-reasoning-row')).toHaveLength(0);
  const liveToggle = document.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
  expect(liveToggle.getAttribute('aria-expanded')).toBe('false');
  await act(async () => liveToggle.click());
  await flush();
  expect(document.querySelectorAll('.om-sa-reasoning-row')).toHaveLength(1);
  expect(document.querySelector('.om-sa-reasoning-label')?.textContent).toMatch(/Thinking… · \d+(?:\.\d+)?s/);

  // 2. Cancelled mid-run turn renders recovery card with step summary and Continue button
  const cancelledChat: SuperAgentChat = {
    ...baseChat,
    state: 'cancelled',
    error: undefined,
    lastTurnDurationMs: 116_000,
    messages: [
      { id: 'u-1', role: 'user', text: 'Build a racing game', createdAt: 1000 },
      {
        id: 't-done',
        role: 'tool',
        text: 'openmotion_read_workflow',
        createdAt: 2000,
        toolEvent: {
          callId: 'c-done',
          tool: 'openmotion_read_workflow',
          label: 'Read workflow guidance',
          status: 'completed',
          category: 'mcp',
          startedAt: 2000,
          finishedAt: 2006,
          durationMs: 6,
          inputPreview: JSON.stringify({ workflow: 'game', section: 'review' }),
        },
      },
      { id: 'r-old-empty', role: 'reasoning', text: '', status: 'completed', durationMs: 110_000, createdAt: 3000 },
      {
        id: 'r-done',
        role: 'reasoning',
        text: 'Considering 2D widescreen racing...',
        status: 'completed',
        durationMs: 54_000,
        createdAt: 3500,
      },
    ],
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={cancelledChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onContinue={onContinue}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const interruptedCard = document.querySelector('.om-sa-interrupted-card')!;
  expect(interruptedCard).toBeTruthy();
  expect(interruptedCard.textContent).toContain('Stopped before finishing');
  expect(interruptedCard.textContent).toContain('2 steps');
  expect(document.querySelectorAll('.om-sa-reasoning-row')).toHaveLength(1);
  expect(document.querySelector('.om-sa-tool-summary')?.textContent).toBe('Game review rubric');
  expect(document.querySelector('.om-sa-step-time')?.textContent).toBe('6ms');
  const continueBtn = interruptedCard.querySelector('.om-sa-continue-btn') as HTMLButtonElement;
  expect(continueBtn.textContent).toContain('Continue');
  await act(async () => continueBtn.click());
  expect(onContinue).toHaveBeenCalledTimes(1);

  // 3. Failed turn with chat.error also offers Continue inside .om-sa-error-card
  const failedChat: SuperAgentChat = {
    ...cancelledChat,
    state: 'failed',
    error: 'Server restarted while the Agent was running. Click Continue to resume from where it left off.',
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={failedChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onContinue={onContinue}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const errorCard = document.querySelector('.om-sa-error-card')!;
  expect(errorCard).toBeTruthy();
  expect(errorCard.textContent).toContain('Server restarted while the Agent was running.');
  const errorContinueBtn = errorCard.querySelector('.om-sa-continue-btn') as HTMLButtonElement;
  expect(errorContinueBtn).toBeTruthy();
  await act(async () => errorContinueBtn.click());
  expect(onContinue).toHaveBeenCalledTimes(2);
});

it('auto-enters Game mode when opened from Game Studio, plays games in Artifact Viewer without creating empty chats, and supports remix selection', async () => {
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  onTestFinished(() => vi.unstubAllGlobals());
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  let chatCreateCalls = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/motion-api/super-agent/chats') && method === 'POST') {
      chatCreateCalls += 1;
    }
    if (url.includes('/motion-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/motion-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.includes('/motion-api/games')) return jsonResponse({ games: [] });
    return jsonResponse({});
  });

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="game"
          requestedGameId="community-little-prince"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  // Opening a game directly leaves the composer and template browser available beside the trial.
  expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe('game');
  expect(container.querySelector('.om-sa-mode-hero')).toBeNull();
  expect(container.querySelector('.om-sa-stream-head')).toBeNull();
  expect(container.querySelector('.om-sa-game-search input')).toBeTruthy();
  expect(container.querySelector('.om-sa-game-sort [role="combobox"]')).toBeTruthy();
  const landscapeCover = container.querySelector<HTMLElement>('.om-sa-game-tile[data-orientation="landscape"] .om-sa-game-tile-cover');
  const portraitCover = container.querySelector<HTMLElement>('.om-sa-game-tile[data-orientation="portrait"] .om-sa-game-tile-cover');
  expect(landscapeCover?.style.aspectRatio).toBe(`${16 / 9} / 1`);
  expect(portraitCover?.style.aspectRatio).toBe(`${3 / 4} / 1`);
  expect(container.querySelector('.om-sa-game-tile-play-badge')).toBeNull();
  expect(container.querySelector('.om-sa-game-tile:not([data-playing]) .om-sa-game-tile-play-meta .om-sa-showcase-action-cue')?.textContent).toBe('Try game');

  // requestedGameId opens immediately in the right-hand Artifact Viewer without creating an empty chat
  const viewer = container.querySelector('.om-sa-viewer');
  expect(viewer).toBeTruthy();
  expect(viewer?.textContent).toContain('The Little Prince: Star Journey');
  expect(viewer?.querySelector('button[aria-label="Close viewer"]')).toBeTruthy();
  expect(viewer?.querySelector('.om-sa-publish-trigger')).toBeNull();
  const targetTrigger = viewer?.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  expect(targetTrigger?.textContent).toContain('The Little Prince: Star Journey');
  await act(async () => targetTrigger.click());
  await flush();
  expect(document.querySelector<HTMLInputElement>('.om-sa-game-switcher-popover input[aria-label="Artifact address bar"]')?.value).toBe('littleprince.dev');
  await act(async () => targetTrigger.click());
  await flush();
  expect(chatCreateCalls).toBe(0);

  // Clicking "Remix" in the game feed rail adds a template chip and editable prompt.
  const viewerUseBtn = viewer?.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Remix"]')!;
  expect(viewerUseBtn).toBeTruthy();
  expect(viewerUseBtn.textContent).toContain('Remix');
  await act(async () => viewerUseBtn.click());
  await flush();
  const remixChip = container.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip');
  expect(remixChip?.textContent).toContain('The Little Prince: Star Journey');
  expect(remixChip?.querySelector('.om-sa-attachment-thumb')).toBeTruthy();
  // Single chip relies on its own × remove button without a redundant Clear button
  expect(container.querySelector('.om-sa-composer-chips .om-sa-chip-clear')).toBeNull();

  const gameInput = getComposerEditor(container);
  expect(gameInput.textContent).toBe('Make a game based on The Little Prince: Star Journey.');
  expect((container.querySelector('.om-sa-send-btn') as HTMLButtonElement).disabled).toBe(false);
  const topBarAfterRemix = container.querySelector('.om-sa-composer-top-bar')!;
  expect(topBarAfterRemix.querySelector('.om-sa-composer-top-pill')?.textContent).toBe('Genre');
  expect(topBarAfterRemix.textContent).toContain('Art style');
  expect(topBarAfterRemix.querySelector('button[aria-haspopup="listbox"] [data-ratio="9:16"]')).not.toBeNull();
  expect(topBarAfterRemix.querySelectorAll('[data-active]').length).toBe(1);

  // Removing the Remix chip clears the chip tray and restores the default Game placeholder
  const removeRemixChip = container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')!;
  await act(async () => removeRemixChip.click());
  await flush();
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();
  expect(gameInput.textContent).toBe('');

  // Selecting a gallery template fills an editable draft and preserves user edits across toggles.
  // The list pages its results, so search for this community racer.
  const racingGame = communityGames.find(game => game.id === 'community-turbo-kart')!;
  const searchInput = container.querySelector<HTMLInputElement>('.om-sa-game-search input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, racingGame.title);
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
  const racingRemixBtn = container.querySelector<HTMLButtonElement>(`.om-sa-game-tile-remix[aria-label="Remix: ${racingGame.title}"]`)!;
  await act(async () => racingRemixBtn.click());
  expect(gameInput.textContent).toBe(`Make a game based on ${racingGame.title}.`);
  expect(container.querySelectorAll('[data-testid="composer-remix-glow"]')).toHaveLength(1);
  await act(async () => racingRemixBtn.click());
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();
  expect(container.querySelector('[data-testid="composer-remix-glow"]')).toBeNull();
  expect(gameInput.textContent).toBe('');
  await act(async () => racingRemixBtn.click());
  await typeInComposer(gameInput, 'Make the race three laps.', { clear: true });
  await act(async () => racingRemixBtn.click());
  expect(gameInput.textContent).toBe('Make the race three laps.');

  // Selecting another template when user has already typed preserves their prompt text untouched
  await act(async () => racingRemixBtn.click());
  expect(gameInput.textContent).toBe('Make the race three laps.');

  // Clear the search so the rest of the AAA batch shows again.
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, '');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();

  // Clicking a masonry card cover opens it directly in the viewer (with preconnect on focus)
  const sampleCommunity = communityGames.find(game => game.id === 'community-tennis-go-wild')!;
  const communityCover = container.querySelector<HTMLButtonElement>(`.om-sa-game-tile-cover[aria-label="Try game: ${sampleCommunity.title}"]`)!;
  expect(communityCover.closest('.om-sa-game-tile')?.querySelector(`a[href="${sampleCommunity.external!.postUrl}"]`)).toBeNull();
  const origin = new URL(sampleCommunity.external!.url).origin;
  await act(async () => communityCover.focus());
  expect(document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)).toBeTruthy();

  await act(async () => communityCover.click());
  const gameFrame = () => container.querySelector<HTMLIFrameElement>(`iframe[title="${sampleCommunity.title}"]`);
  const originalFrame = gameFrame();
  expect(originalFrame?.getAttribute('src')).toBe(sampleCommunity.external!.url);
  expect(container.querySelector('.om-sa-mode-hero')).toBeNull();
  expect(container.querySelector('.om-sa-stream-head')).toBeNull();
  expect(communityCover.closest('.om-sa-game-tile')?.querySelector('.om-sa-game-tile-play-meta [data-playing]')?.textContent).toBe('Playing');

  expect(viewer?.querySelector('button[aria-label="Browser options"]')).toBeNull();
  const moreActions = viewer!.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="More actions"]')!;
  await act(async () => moreActions.click());
  await flush();
  const menu = document.querySelector('.om-gf-more-menu')!;
  const menuItems = [...menu.querySelectorAll('[role="menuitem"]')];
  expect(menuItems.some(item => item.textContent === 'Open external')).toBe(true);
  const credit = menuItems.at(-1);
  expect(credit?.textContent).toBe(`Original author · ${sampleCommunity.external!.author}`);
  expect(credit?.getAttribute('href')).toBe(sampleCommunity.external!.postUrl);
  expect(credit?.getAttribute('target')).toBe('_blank');
  expect(menu.lastElementChild).toBe(credit);
  await act(async () => moreActions.click());
  await flush();

  await act(async () => communityCover.click());
  expect(gameFrame()).toBe(originalFrame);

  const reload = container.querySelector<HTMLButtonElement>('.om-sa-viewer button[aria-label="Reload"]')!;
  await act(async () => reload.click());
  expect(gameFrame()).not.toBe(originalFrame);

  // Hero cards are display-only; games are opened from the template list.

  const search = container.querySelector<HTMLInputElement>('.om-sa-game-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(search, 'Gate Legion');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const bundledCover = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover[aria-label="Try game: Gate Legion"]')!;
  expect(bundledCover).toBeTruthy();
  await act(async () => bundledCover.click());
  await flush();

  const trialFrame = viewer?.querySelector<HTMLIFrameElement>('iframe[title="Gate Legion"]');
  expect(trialFrame?.getAttribute('src')).toContain('/motion-api/games/gate-legion/play/index.html');
  expect(trialFrame?.closest('.om-sa-iframe-stage')?.getAttribute('data-viewport')).toBe('mobile');
  expect(viewer?.querySelector('.om-gf-rail button[aria-label="Remix"]')).not.toBeNull();
  expect(viewer?.querySelector('.om-gf-rail button[aria-label="Share"]')).not.toBeNull();
  expect(viewer?.querySelector('.om-sa-view-mode-trigger, .om-sa-annotate-btn, .om-sa-publish-trigger')).toBeNull();
  const trialViewport = viewer!.querySelector<HTMLButtonElement>('button[aria-label="Viewport presets"]')!;
  await act(async () => trialViewport.click());
  const desktopPreset = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-device-menu [role="menuitemradio"]')]
    .find(button => button.textContent?.includes('Desktop'))!;
  await act(async () => desktopPreset.click());
  expect(trialFrame?.closest('.om-sa-iframe-stage')?.getAttribute('data-viewport')).toBe('desktop');
  expect(viewer?.querySelector('iframe[title="Gate Legion"]')).toBe(trialFrame);

  // Switching to New tab inside Game mode keeps data-stage-viewer & studioMode locked, and typing a URL opens a local web tab without jumping or mutating the left chat/composer
  expect(container.querySelector('.om-super-agent')?.getAttribute('data-stage-viewer')).toBe('true');
  await typeInComposer(gameInput, 'Keep my draft intact', { clear: true });
  const switcherForNewTab = viewer!.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcherForNewTab.click());
  await flush();
  const newTabBtn = document.querySelector<HTMLButtonElement>('.om-sa-game-newtab-action')!;
  expect(newTabBtn).toBeTruthy();
  await act(async () => newTabBtn.click());
  await flush();
  expect(container.querySelector('.om-super-agent')?.getAttribute('data-stage-viewer')).toBe('true');
  expect(viewer?.getAttribute('data-studio-mode')).toBe('game');

  const newTabSearchInput = viewer!.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  expect(newTabSearchInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(newTabSearchInput, 'example.com');
    newTabSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
    newTabSearchInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
  await vi.waitFor(async () => {
    await flush();
    expect(viewer?.querySelector('[data-testid="mock-web-browser"]')?.textContent).toContain('https://example.com/');
  }, { timeout: 5000 });
  expect(viewer?.querySelector('[data-testid="mock-web-browser"]')?.getAttribute('data-endpoint')).toContain('/motion-api/super-agent/browser/');
  expect(container.querySelector('.om-sa-stream-head')).toBeTruthy();
  expect(chatCreateCalls).toBe(0);
  expect(gameInput.textContent).toBe('Keep my draft intact');
  expect(container.querySelector('.om-sa-deliverables')).toBeNull();

  // Can switch back to the open game tab from the switcher without losing tabs
  const switcherOnWebTab = viewer!.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcherOnWebTab.click());
  await flush();
  const gameTabOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-tab-select')].find(b => b.textContent?.includes('Gate Legion'))!;
  expect(gameTabOption).toBeTruthy();
  await act(async () => gameTabOption.click());
  await flush();
  expect(viewer?.querySelector('iframe[title="Gate Legion"]')).toBeTruthy();
  expect(container.querySelector('.om-sa-stream-head')).toBeNull();

  // Closing the last game preview tab via the switcher collapses the split viewer back to the full homepage
  const closeAllPreviewTabs = async () => {
    for (let i = 0; i < 10; i++) {
      if (!container.querySelector('.om-sa-viewer')) break;
      if (!document.querySelector('.om-sa-game-tab-close')) {
        const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]');
        if (!switcher) break;
        await act(async () => switcher.click());
        await flush();
      }
      const closeTab = document.querySelector<HTMLButtonElement>('.om-sa-game-tab-close');
      if (!closeTab) break;
      await act(async () => closeTab.click());
      await flush();
    }
  };
  await closeAllPreviewTabs();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();

  // The landing hero returns after closing the trial.
  expect(container.querySelectorAll('.om-sa-game-cover-grid img')).toHaveLength(8);
  const covers = [...container.querySelectorAll<HTMLElement>('.om-sa-game-cover-grid [data-cover-id]')];
  const sources = covers.map(cover => cover.querySelector('video')?.getAttribute('src'));
  expect(sources).toEqual(covers.map(cover => gamePreviewUrl(`hero-${cover.dataset.coverId}`)));
  expect(new Set(sources).size).toBe(8);
  expect(container.querySelectorAll('.om-sa-game-cover-grid figcaption')).toHaveLength(4);
  expect(container.querySelector('.om-sa-game-cover-column > :last-child figcaption')).toBeNull();

  // The hero switch moves to the AAA headline and display cards, then back
  const [moneyKey, epicKey] = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-sa-game-mode-option'));
  expect(moneyKey.getAttribute('aria-checked')).toBe('true');
  await act(async () => epicKey.click());
  await flush();
  expect(epicKey.getAttribute('aria-checked')).toBe('true');
  expect(container.querySelectorAll('.om-sa-game-cover-stage figure')).toHaveLength(7);
  expect(container.querySelector('.om-sa-game-cover-stage img, .om-sa-game-cover-stage video[poster]')).toBeNull();
  expect(container.querySelectorAll('.om-sa-game-cover-stage video[autoplay]')).toHaveLength(7);
  expect(container.querySelector('.om-sa-mode-hero-copy h2')?.textContent).toBe('Make your next viral game.');
  await act(async () => moneyKey.click());
  await flush();
  expect(container.querySelector('.om-sa-mode-hero-copy h2')?.textContent).toBe('Build games. Turn play into pay.');

  // Random play from the primary navigation opens the right-hand viewer directly on a game from the feed pool without creating a chat,
  // and clicking "Next game" switches in-place cleanly without stacking extra tabs.
  const randomPlay = container.querySelector<HTMLButtonElement>('.om-sa-game-showcase-nav .om-sa-game-bar-surprise')!;
  expect(randomPlay.textContent).toBe('Play a random game');
  await act(async () => randomPlay.click());
  await flush();

  const feedViewer = container.querySelector('.om-sa-viewer');
  expect(feedViewer).toBeTruthy();
  expect(feedViewer?.querySelector('[data-game-feed-stage]')).toBeTruthy();
  expect(chatCreateCalls).toBe(0);
  const firstFeedGameId = feedViewer?.querySelector('[data-game-feed-stage]')?.getAttribute('data-game-id');
  expect(firstFeedGameId).toBeTruthy();
  expect(feedViewer?.querySelector('.om-sa-game-tab-count')).toBeNull();

  const nextFeedBtn = feedViewer?.querySelector<HTMLButtonElement>('button[aria-label="Next game"]')!;
  expect(nextFeedBtn).toBeTruthy();
  await act(async () => nextFeedBtn.click());
  await flush();

  const secondFeedGameId = feedViewer?.querySelector('[data-game-feed-stage]')?.getAttribute('data-game-id');
  expect(secondFeedGameId).toBeTruthy();
  expect(secondFeedGameId).not.toBe(firstFeedGameId);
  expect(feedViewer?.querySelector('.om-sa-game-tab-count')).toBeNull();

  await closeAllPreviewTabs();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
});

it('stages a built-in template as a reference chip with an editable prompt on Remix from both the template tile and the viewer feed without copying immediately', async () => {
  const localTemplate = {
    id: 'local-lantern-hop',
    title: 'Lantern Hop',
    description: 'Leap across lantern rooftops at dusk.',
    genre: 'platformer' as const,
    style: 'illustrated' as const,
    setting: 'fantasy' as const,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape' as const,
    playableAd: false,
    status: 'published' as const,
    cover: '/games/local-lantern-hop/cover.png',
    playUrl: '/motion-api/games/local-lantern-hop/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0 as const,
    favorite: false,
    source: 'template' as const,
    remixOf: null,
    controls: '',
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  };
  let remixEndpointCalls = 0;
  let chatCreateCalls = 0;

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/motion-api/super-agent/chats') && method === 'POST') {
      chatCreateCalls += 1;
      return jsonResponse({});
    }
    if (url.includes('/motion-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/motion-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.endsWith('/motion-api/games/local-lantern-hop/remix') && method === 'POST') {
      remixEndpointCalls += 1;
      return jsonResponse({}, 201);
    }
    if (url.includes('/motion-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="game"
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();
    await flush();

    // Filter to Platformer so the local template is immediately visible and click Remix
    const platformerTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')]
      .find(tab => tab.textContent?.includes('Platformer'))!;
    await act(async () => platformerTab.click());
    await flush();

    const localRemixBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix[aria-label="Remix: Lantern Hop"]')!;
    expect(localRemixBtn).toBeTruthy();

    await act(async () => {
      localRemixBtn.click();
    });
    await flush();

    // Must not call /remix or start a chat until the user confirms and clicks Send.
    expect(remixEndpointCalls).toBe(0);
    expect(chatCreateCalls).toBe(0);
    expect(localRemixBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip')?.textContent).toContain('Lantern Hop');
    const editor = getComposerEditor();
    expect(editor.textContent?.trim()).toBe('Make a game based on Lantern Hop.');
    expect(document.activeElement === editor || editor.contains(document.activeElement)).toBe(true);
    expect(container.querySelector('.om-sa-viewer')).toBeNull();

    // Deselect via the chip remove button, then play the template and click Remix in the viewer feed.
    const removeChipBtn = container.querySelector<HTMLButtonElement>('.om-sa-composer-chips .om-sa-chip-remove')!;
    await act(async () => removeChipBtn.click());
    await flush();
    expect(container.querySelector('.om-sa-game-remix-chip')).toBeNull();

    const templateCover = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover[aria-label="Try game: Lantern Hop"]')!;
    await act(async () => templateCover.click());
    await flush();
    await flush();
    const prevSweep = container.querySelector('.om-sa-template-sweep');
    const viewerRemixBtn = container.querySelector<HTMLButtonElement>('.om-sa-viewer .om-gf-rail button[aria-label="Remix"]')!;
    expect(viewerRemixBtn).toBeTruthy();
    await act(async () => {
      viewerRemixBtn.click();
    });
    await flush();
    await flush();

    expect(remixEndpointCalls).toBe(0);
    expect(chatCreateCalls).toBe(0);
    expect(container.querySelectorAll('.om-sa-composer-chips .om-sa-game-remix-chip')).toHaveLength(1);
    expect(container.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip')?.textContent).toContain('Lantern Hop');
    expect(getComposerEditor().textContent?.trim()).toBe('Make a game based on Lantern Hop.');
    const sweeps = container.querySelectorAll('.om-sa-template-sweep');
    expect(sweeps).toHaveLength(1);
    expect(sweeps[0]).not.toBe(prevSweep);
    // Flowing glowing border stays active after programmatic focus until the user hovers or activates the composer.
    expect(container.querySelectorAll('[data-testid="composer-remix-glow"]')).toHaveLength(1);
    const dockFrame = container.querySelector<HTMLElement>('.om-sa-dock-frame')!;
    await act(async () => {
      dockFrame.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="composer-remix-glow"]')).toBeNull();
    // Clicking Remix again re-enables the border glow.
    await act(async () => {
      viewerRemixBtn.click();
    });
    await flush();
    expect(container.querySelectorAll('[data-testid="composer-remix-glow"]')).toHaveLength(1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

async function sendAfterTemplateRemix(options: { pickPortrait: boolean }) {
  const CHAT_ID = '44444444-4444-4444-4444-444444444444';
  const COPY_ID = '55555555-5555-5555-5555-555555555555';
  const localTemplate = {
    id: 'local-lantern-hop',
    title: 'Lantern Hop',
    description: 'Leap across lantern rooftops at dusk.',
    genre: 'platformer' as const,
    style: 'pixel' as const,
    setting: 'fantasy' as const,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape' as const,
    playableAd: false,
    status: 'published' as const,
    cover: '/games/local-lantern-hop/cover.png',
    playUrl: '/motion-api/games/local-lantern-hop/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0 as const,
    favorite: false,
    source: 'template' as const,
    remixOf: null,
    controls: '',
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  };
  const copy: GameCard = {
    ...localTemplate,
    id: COPY_ID,
    source: 'mine',
    status: 'ready',
    remixOf: localTemplate.id,
    playUrl: `/motion-api/games/${COPY_ID}/play/index.html`,
  };
  const fastPathInstruction = `This workspace game ${COPY_ID} is a remix game copied from a complete, playable built-in template (code, assets, cover, controls, and metadata are already in place). Brief: Leap across lantern rooftops at dusk.`;
  const createdChat: SuperAgentChat = {
    id: CHAT_ID,
    title: 'Lantern Hop',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 1000,
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };
  let createGameCalls = 0;
  const remixBodies: unknown[] = [];
  let createChatBody: any = null;
  let turnBody: any = null;
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/motion-api/super-agent/chats') && method === 'POST' && !url.includes('/turn')) {
      createChatBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: createdChat });
    }
    if (url.includes(`/motion-api/super-agent/chats/${CHAT_ID}/turn`) && method === 'POST') {
      turnBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: { ...createdChat, state: 'running' } });
    }
    if (url.includes(`/motion-api/super-agent/chats/${CHAT_ID}`)) return jsonResponse({ conversation: createdChat });
    if (url.includes('/motion-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/motion-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.endsWith('/motion-api/games/local-lantern-hop/remix') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      remixBodies.push(body);
      return jsonResponse({ game: { ...copy, ...body, id: COPY_ID, status: 'ready' }, agentInstruction: fastPathInstruction }, 201);
    }
    if (url.endsWith('/motion-api/games') && method === 'POST') {
      createGameCalls += 1;
      return jsonResponse({ game: { ...copy, id: 'unexpected-new-game', remixOf: null }, agentInstruction: 'build' }, 201);
    }
    if (url.includes('/motion-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="game"
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();
    await flush();

    const platformerTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')]
      .find(tab => tab.textContent?.includes('Platformer'))!;
    await act(async () => platformerTab.click());
    await flush();
    const remixBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix[aria-label="Remix: Lantern Hop"]')!;
    await act(async () => remixBtn.click());
    await flush();
    await flush();
    expect(container.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip')?.textContent).toContain('Lantern Hop');
    expect(getComposerEditor().textContent?.trim()).toBe('Make a game based on Lantern Hop.');
    expect(remixBodies).toEqual([]);

    if (options.pickPortrait) {
      const topBar = container.querySelector('.om-sa-composer-top-bar')!;
      const layoutTrigger = topBar.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
      await act(async () => layoutTrigger.click());
      await flush();
      const portraitOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')].find(b => b.textContent?.includes('Portrait'))!;
      await act(async () => portraitOption.click());
      await flush();
    }

    await typeInComposer(getComposerEditor(), ' Swap the hero for a rubber duck');
    await flush();
    const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    await act(async () => sendBtn.click());
    await flush();
    await flush();

    return { createGameCalls, remixBodies, createChatBody, turnBody, COPY_ID, fastPathInstruction };
  } finally {
    globalThis.fetch = origFetch;
  }
}

it('materializes the built-in template remix only when the user confirms and sends their edit', async () => {
  const run = await sendAfterTemplateRemix({ pickPortrait: false });
  expect(run.createGameCalls).toBe(0);
  expect(run.remixBodies).toEqual([{}]);
  expect(run.createChatBody?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: run.COPY_ID });
  expect(run.turnBody?.text).toContain('Swap the hero for a rubber duck');
  expect(run.turnBody?.hiddenInstructions).toContain(run.fastPathInstruction);
  expect(run.turnBody?.hiddenInstructions).toContain('The user wrote custom text in this turn');
});

it('persists layout overrides picked after staging a template remix on the single remix call at send time', async () => {
  const run = await sendAfterTemplateRemix({ pickPortrait: true });
  expect(run.createGameCalls).toBe(0);
  expect(run.remixBodies).toEqual([{ orientation: 'portrait' }]);
  expect(run.createChatBody?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: run.COPY_ID });
  expect(run.turnBody?.hiddenInstructions).toContain('Requested remix overrides: Layout: Portrait (9:16).');
});

it('forwards explicit composer parameter overrides when remixing a local built-in game template', async () => {
  const REMIX_CHAT_ID = '22222222-2222-2222-2222-222222222222';
  const REMIXED_GAME_ID = '33333333-3333-3333-3333-333333333333';
  const localTemplate = {
    id: 'local-lantern-hop',
    title: 'Lantern Hop',
    description: 'Leap across lantern rooftops at dusk.',
    genre: 'platformer' as const,
    style: 'illustrated' as const,
    setting: 'fantasy' as const,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape' as const,
    playableAd: false,
    status: 'published' as const,
    cover: '/games/local-lantern-hop/cover.png',
    playUrl: '/motion-api/games/local-lantern-hop/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0 as const,
    favorite: false,
    source: 'template' as const,
    remixOf: null,
    controls: '',
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  };
  let remixEndpointCalls = 0;
  let remixRequestBody: any = null;
  let turnBody: any = null;
  let createChatBody: any = null;
  const createdChat: SuperAgentChat = {
    id: REMIX_CHAT_ID,
    title: 'Remix · Lantern Hop',
    engine: 'codex',
    model: 'gpt-5',
    intent: 'game',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 1000,
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/motion-api/super-agent/chats') && method === 'POST' && !url.includes('/turn')) {
      createChatBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: createdChat });
    }
    if (url.includes(`/motion-api/super-agent/chats/${REMIX_CHAT_ID}/turn`) && method === 'POST') {
      turnBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ conversation: { ...createdChat, state: 'running' } });
    }
    if (url.includes(`/motion-api/super-agent/chats/${REMIX_CHAT_ID}`)) return jsonResponse({ conversation: createdChat });
    if (url.includes('/motion-api/super-agent/chats')) return jsonResponse({ conversations: [] });
    if (url.includes('/motion-api/super-agent/resources')) return jsonResponse({ items: [], counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 } });
    if (url.includes('/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }] });
    }
    if (url.includes('/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        runtimes: [{
          id: 'local-direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.endsWith('/motion-api/games/local-lantern-hop/remix') && method === 'POST') {
      remixEndpointCalls += 1;
      remixRequestBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({
        game: {
          ...localTemplate,
          ...remixRequestBody,
          id: REMIXED_GAME_ID,
          source: 'mine',
          status: 'draft',
          remixOf: localTemplate.id,
          playUrl: `/motion-api/games/${REMIXED_GAME_ID}/play/index.html`,
        },
        agentInstruction: 'Use openmotion_game_* tools to remix Lantern Hop.',
      });
    }
    if (url.includes('/motion-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode="game"
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();
    await flush();

    // Pick Art style = Pixel art and Screen layout = Portrait in composer before clicking Remix
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-game-mode-option:last-child')!.click());
    const topBar = container.querySelector('.om-sa-composer-top-bar')!;
    const styleTrigger = [...topBar.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Art style'))!;
    await act(async () => styleTrigger.click());
    await flush();
    const pixelOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-art-option')].find(b => b.textContent?.includes('Pixel art'))!;
    await act(async () => pixelOption.click());
    await flush();

    const layoutTrigger = topBar.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
    await act(async () => layoutTrigger.click());
    await flush();
    const portraitOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')].find(b => b.textContent?.includes('Portrait'))!;
    await act(async () => portraitOption.click());
    await flush();

    // Filter to Platformer and click Remix -> seeds template into composer so explicit overrides are forwarded on send.
    const platformerTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')]
      .find(tab => tab.textContent?.includes('Platformer'))!;
    await act(async () => platformerTab.click());
    await flush();

    const localRemixBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix[aria-label="Remix: Lantern Hop"]')!;
    expect(localRemixBtn).toBeTruthy();
    await act(async () => localRemixBtn.click());
    await flush();
    expect(remixEndpointCalls).toBe(0);

    const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => sendBtn.click());
    await flush();

    expect(remixEndpointCalls).toBe(1);
    expect(remixRequestBody).toEqual({ style: 'pixel', orientation: 'portrait' });
    expect(turnBody?.text).toBe('Make a game based on Lantern Hop.');
    expect(turnBody?.hiddenInstructions).toContain('Requested remix overrides: Style: Pixel art, Layout: Portrait (9:16).');
    expect(turnBody?.hiddenInstructions).toContain('style=pixel');
    expect(turnBody?.hiddenInstructions).toContain('orientation=portrait 9:16');
    expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('Pixel art');
    expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('9:16');
    expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toContain('Remix · Lantern Hop');
    // The draft copy already holds the template's files, so the chat opens it for play right away.
    expect(createChatBody?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: REMIXED_GAME_ID });
  } finally {
    globalThis.fetch = origFetch;
  }
});

it('sends built-in template instant-delivery vs in-place-edit inference signals when composer has a seeded template', async () => {
  const REMIXED_GAME_ID = 'remixed-sky-lantern-as-is';
  const localTemplate = {
    id: 'local-sky-lantern-dash',
    title: 'Sky Lantern Dash',
    description: 'Bounce between glowing paper lanterns.',
    controls: 'Tap or press Space to jump between lanterns.',
    genre: 'platformer' as const,
    style: '3d' as const,
    setting: 'fantasy' as const,
    orientation: 'landscape' as const,
    multiplayer: false,
    maxPlayers: 1,
    status: 'published' as const,
    cover: '/games/local-sky-lantern-dash/cover.png',
    playUrl: '/motion-api/games/local-sky-lantern-dash/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0 as const,
    favorite: false,
    source: 'template' as const,
    remixOf: null,
    createdAt: '2026-11-20T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
  };
  let turnPayload: any = null;
  let remixRequestBody: any = null;

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.endsWith('/motion-api/games/local-sky-lantern-dash/remix') && method === 'POST') {
      remixRequestBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({
        game: {
          ...localTemplate,
          id: REMIXED_GAME_ID,
          source: 'mine',
          status: 'draft',
          remixOf: localTemplate.id,
          playUrl: `/motion-api/games/${REMIXED_GAME_ID}/play/index.html`,
        },
        agentInstruction: `This workspace game ${REMIXED_GAME_ID} is a remix game copied from a complete, playable built-in template.`,
      });
    }
    if (url.includes('/motion-api/games')) return jsonResponse({ games: [localTemplate] });
    return jsonResponse({});
  });

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={null}
            requestedMode="game"
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={[]}
            gameTemplateSeed={{ id: 1, game: localTemplate }}
            agents={[{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }]}
            selection={{ engine: 'codex', model: 'gpt-5', reasoning: 'medium' }}
            permissionMode="auto"
            onRetryLoad={vi.fn()}
            onOpenSidebar={vi.fn()}
            onToggleViewer={vi.fn()}
            onRenameChat={vi.fn()}
            onChangeSelection={vi.fn()}
            onChangePermissionMode={vi.fn()}
            onSend={async (text, meta) => {
              turnPayload = { text, ...meta };
              return true;
            }}
            onStop={vi.fn()}
            onApprove={vi.fn()}
            onAttachmentsChange={vi.fn()}
            onOpenArtifactId={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();
    await flush();

    const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    await act(async () => sendBtn.click());
    await flush();

    expect(remixRequestBody).toEqual({});
    expect(turnPayload?.text).toBe('Make a game based on Sky Lantern Dash.');
    expect(turnPayload?.hiddenInstructions).toContain('No template parameters were overridden.');
    expect(turnPayload?.hiddenInstructions).toContain('The user did not write custom modification text in this turn.');
    expect(turnPayload?.hiddenInstructions).toContain('Controls: Tap or press Space to jump between lanterns.');
    expect(turnPayload?.hiddenInstructions).toContain(`opendesign_project_write(action="set_status", studio="game", projectId="${REMIXED_GAME_ID}", status="ready")`);
    expect(turnPayload?.hiddenInstructions).toContain(`opendesign_present(target="artifact", studio="game", projectId="${REMIXED_GAME_ID}")`);
    expect(turnPayload?.hiddenInstructions).not.toContain('Proceed directly to building and testing');
    expect(turnPayload?.hiddenInstructions).not.toContain('Additional user notes:');
  } finally {
    globalThis.fetch = origFetch;
  }
});

it('consumes Cloud deploy requests across viewer remounts and aborts deploy when opening a game fails', async () => {
  let failPatch = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/motion-api/web-publish/')) {
      return new Response(
        JSON.stringify({
          targetKind: 'game',
          targetId: 'community-little-prince',
          projectId: 'community-little-prince',
          accountSignedIn: false,
          accountState: 'signed-out',
          publications: [],
          deployments: [],
          active: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/motion-api/settings/account')) {
      return new Response(JSON.stringify({ state: 'signed-out' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && init?.method === 'PATCH' && failPatch) {
      return new Response(JSON.stringify({ error: 'Network unavailable' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    return origFetch(input, init);
  }) as any;

  // 1) Deploy once, close viewer (unmounts WebPublishPopover), then Play another game -> popover must NOT auto-open again
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="game"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  const deployBtn = container.querySelector('.om-sa-game-tile .om-sa-game-tile-deploy') as HTMLButtonElement;
  expect(deployBtn).toBeTruthy();
  await act(async () => deployBtn.click());
  await flush();
  expect(document.querySelector('.om-web-publish-popover')).toBeTruthy();

  // Close the viewer so WebPublishPopover unmounts
  const closeViewerBtn = container.querySelector('button[aria-label="Close viewer"]') as HTMLButtonElement;
  expect(closeViewerBtn).toBeTruthy();
  await act(async () => closeViewerBtn.click());
  await flush();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  expect(document.querySelector('.om-web-publish-popover')).toBeNull();

  // Click a masonry game card cover to play -> viewer remounts, but Cloud share popover must stay closed
  const playCover = container.querySelector('.om-sa-game-tile .om-sa-game-tile-cover') as HTMLButtonElement;
  expect(playCover).toBeTruthy();
  await act(async () => playCover.click());
  await flush();
  expect(container.querySelector('.om-sa-viewer')).toBeTruthy();
  expect(document.querySelector('.om-web-publish-popover')).toBeNull();

  // 2) With an active chat that has game A selected, failing PATCH on Cloud deploy for game B must NOT open game A's popover
  const emptyGameChat: SuperAgentChat = {
    ...sampleChat,
    messages: [],
    artifacts: [
      {
        id: 'game:game-a',
        kind: 'game-project',
        title: 'Game A',
        projectId: 'game-a',
        url: '/motion-api/games/game-a/play/index.html',
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    activeArtifactId: 'game:game-a',
  };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats/${CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ conversation: emptyGameChat }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return prevFetch(input, init);
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={CHAT_ID}
          requestedMode="game"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  failPatch = true;
  const deployGameBBtn = container.querySelector('.om-sa-game-tile .om-sa-game-tile-deploy') as HTMLButtonElement;
  expect(deployGameBBtn).toBeTruthy();
  await act(async () => deployGameBBtn.click());
  await flush();
  expect(document.querySelector('.om-web-publish-popover')).toBeNull();
});

it('keeps Skill handoff instructions out of visible user messages and renders human-readable approval cards with collapsed technical details', async () => {
  let turnBody: any = null;
  let approveBody: any = null;
  const APPROVAL_CHAT_ID = '66666666-6666-4666-8666-666666666666';
  const rawScriptDetail = JSON.stringify({
    command: 'python3 - <<\'OPENMOTION_SCORE\'\nfrom pathlib import Path\ndestination = Path("欢快背景音乐.wav")\nOPENMOTION_SCORE',
    availableDecisions: ['accept', 'cancel'],
  }, null, 2);

  let currentChat: SuperAgentChat = {
    id: APPROVAL_CHAT_ID,
    title: '2024小游戏',
    intent: 'game',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({
        counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0, workflows: 0, models: 0, games: 0 },
        items: [],
        generatedAt: Date.now(),
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${APPROVAL_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${APPROVAL_CHAT_ID}/turn` && method === 'POST') {
      turnBody = JSON.parse(String(init?.body || '{}'));
      currentChat = {
        ...currentChat,
        state: 'waiting',
        messages: [
          {
            id: 'msg-u1',
            role: 'user',
            text: turnBody.text,
            createdAt: 2001,
            attachments: turnBody.attachments,
            contextTags: turnBody.contextTags,
          },
        ],
        approvals: [
          {
            id: 'appr-audio-1',
            kind: 'command',
            title: 'Command approval',
            detail: rawScriptDetail,
          },
        ],
      };
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${APPROVAL_CHAT_ID}/approve` && method === 'POST') {
      approveBody = JSON.parse(String(init?.body || '{}'));
      currentChat = {
        ...currentChat,
        state: 'idle',
        permissionMode: approveBody.alwaysAllow ? 'auto' : currentChat.permissionMode,
        approvals: [],
      };
      return json({ conversation: currentChat });
    }
    return json({});
  }) as any;

  queueSuperAgentHandoff(buildSuperAgentHandoff(
    { kind: 'game-project', id: 'game-2024', title: '我想做一个2024小游戏', genre: 'casual' },
    {
      prompt: '我想做一个2024小游戏',
      hiddenInstructions: 'Use the openmotion-game Skill to build game game-2024. Read openmotion://workflow/game/start.',
      contextTags: [
        { kind: 'mode', label: 'Game', icon: 'gamepad-line', tone: 'agent' },
        { kind: 'param', label: 'Casual' },
        { kind: 'param', label: '9:16' },
        { kind: 'param', label: 'Single player' },
      ],
      locale: 'zh-CN',
      autoSend: true,
      newChat: true,
    },
  ));

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  // Hidden Skill instructions go to the backend turn payload, never into the visible user bubble
  expect(turnBody?.text).toBe('我想做一个2024小游戏');
  expect(turnBody?.hiddenInstructions).toContain('openmotion-game Skill');
  const userBubble = container.querySelector('.om-sa-user-bubble');
  expect(userBubble?.textContent).toContain('我想做一个2024小游戏');
  expect(userBubble?.textContent).not.toContain('openmotion-game Skill');
  expect(userBubble?.textContent).not.toContain('openmotion://workflow/game/start');

  // Backend still receives contextTags for chat presentation, while the user bubble stays clean without metadata pills or draft game chips
  expect(turnBody?.contextTags?.map((tag: any) => tag.label)).toEqual(['Game', 'Casual', '9:16', 'Single player']);
  expect(container.querySelectorAll('.om-sa-context-tag').length).toBe(0);
  expect(container.querySelector('.om-sa-message[data-role="user"] .om-sa-msg-attachments')).toBeNull();

  // Approval card renders plain-language summary + target chip, with technical details collapsed by default
  const approvalCard = container.querySelector('.om-sa-approval')!;
  expect(approvalCard).toBeTruthy();
  expect(approvalCard.querySelector('.om-sa-approval-title')?.textContent).toBe('Create audio file');
  expect(approvalCard.querySelector('.om-sa-approval-target')?.textContent).toBe('欢快背景音乐.wav');
  expect(approvalCard.querySelector('.om-sa-approval-summary')?.textContent).toContain('欢快背景音乐.wav');
  const detailsEl = approvalCard.querySelector('details.om-sa-approval-details') as HTMLDetailsElement;
  expect(detailsEl).toBeTruthy();
  expect(detailsEl.open).toBe(false);
  expect(detailsEl.querySelector('.om-sa-approval-pre')?.textContent).not.toContain('availableDecisions');

  // Clicking "Always allow" sends alwaysAllow: true and clears the card
  const alwaysAllowBtn = [...approvalCard.querySelectorAll('button')].find(
    b => b.textContent?.trim() === 'Always allow',
  ) as HTMLButtonElement;
  expect(alwaysAllowBtn).toBeTruthy();
  await act(async () => alwaysAllowBtn.click());
  await flush();
  expect(approveBody).toEqual({
    approvalId: 'appr-audio-1',
    accepted: true,
    alwaysAllow: true,
  });
  expect(container.querySelector('.om-sa-approval')).toBeNull();
});

it('FilesChangedCard renders collapsible folder tree, inline diff/image preview, and Open in Code Viewer', async () => {
  const onCopyText = vi.fn();
  const onOpenChangedFile = vi.fn();
  const treeChat: SuperAgentChat = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Action Shooter',
    intent: 'game',
    engine: 'antigravity',
    permissionMode: 'auto',
    projectDir: '/tmp/workspace/games/game-9',
    projectKind: 'game',
    createdAt: 1000,
    updatedAt: 4500,
    state: 'idle',
    artifacts: [
      {
        id: 'game:game-9',
        kind: 'game-project',
        title: 'Action Shooter',
        projectId: 'game-9',
        createdAt: 2000,
        updatedAt: 3000,
      },
    ],
    turnChangedFiles: {
      u1: [
        { action: 'create', path: 'design/plan.md', addedLines: 4, diffPreview: '+# Plan', artifactId: 'game:game-9' },
        { action: 'create', path: 'design/assets.csv', addedLines: 2, diffPreview: '+name,type', artifactId: 'game:game-9' },
        { action: 'create', path: 'design/verification.md', addedLines: 3, diffPreview: '+# Verified', artifactId: 'game:game-9' },
        { action: 'create', path: 'assets/icon.svg', addedLines: 1, diffPreview: '+<svg/>', artifactId: 'game:game-9', previewUrl: '/motion-api/games/game-9/play/assets/icon.svg' },
        { action: 'create', path: 'assets/cover.png', binary: true, sizeBytes: 12400, artifactId: 'game:game-9', previewUrl: '/motion-api/games/game-9/play/assets/cover.png' },
        { action: 'create', path: 'index.html', addedLines: 10, diffPreview: '+<!doctype html>', artifactId: 'game:game-9' },
        { action: 'create', path: 'style.css', addedLines: 8, diffPreview: '+body { margin: 0; }', artifactId: 'game:game-9' },
        { action: 'edit', path: 'client.js', addedLines: 5, removedLines: 1, diffPreview: '-old()\n+new()', artifactId: 'game:game-9' },
        { action: 'create', path: 'logic.js', addedLines: 12, diffPreview: '+export const meta = {};', artifactId: 'game:game-9' },
      ],
    },
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Build action game', createdAt: 1000 },
      { id: 'a1', role: 'assistant', text: 'Done.', createdAt: 4000, status: 'completed' },
    ],
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={treeChat}
          busy={false}
          sending={false}
          engineLabel="Antigravity"
          onOpenArtifactId={vi.fn()}
          onOpenChangedFile={onOpenChangedFile}
          onPreviewAttachment={vi.fn()}
          onCopyText={onCopyText}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const card = container.querySelector('.om-sa-files-changed')!;
  expect(card.textContent).toContain('Files changed (9)');
  expect(card.textContent).toContain('+45');
  expect(card.textContent).toContain('-1');
  // Creative game turns collapse changed files by default above the deliverable card
  expect(card.querySelector('.om-sa-files-changed-list')).toBeNull();
  const initialExpandBtn = card.querySelector<HTMLButtonElement>('.om-sa-files-changed-head-btn')!;
  await act(async () => initialExpandBtn.click());
  await flush();

  const folderNames = [...card.querySelectorAll('.om-sa-file-folder-name')].map(el => el.textContent);
  expect(folderNames).toEqual(['assets', 'design']);
  expect(card.textContent).toContain('index.html');
  expect(card.textContent).toContain('cover.png');
  expect(card.textContent).toContain('assets.csv');

  // Collapse all folders via header action, then re-expand
  const collapseAllBtn = card.querySelector<HTMLButtonElement>('.om-sa-files-head-action-btn')!;
  expect(collapseAllBtn.textContent).toContain('Collapse all');
  await act(async () => collapseAllBtn.click());
  await flush();
  expect(card.textContent).not.toContain('cover.png');
  expect(card.textContent).not.toContain('plan.md');
  expect(card.querySelector('.om-sa-files-head-action-btn')?.textContent).toContain('Expand all');

  await act(async () => collapseAllBtn.click());
  await flush();
  expect(card.textContent).toContain('cover.png');

  // Collapse a single folder (assets)
  const assetsFolderBtn = [...card.querySelectorAll<HTMLButtonElement>('.om-sa-file-folder-trigger')].find(
    el => el.textContent?.includes('assets'),
  )!;
  await act(async () => assetsFolderBtn.click());
  await flush();
  expect(card.textContent).not.toContain('cover.png');
  expect(card.textContent).toContain('plan.md');
  await act(async () => assetsFolderBtn.click());
  await flush();

  // Clicking binary image opens inline preview drawer
  const coverBtn = [...card.querySelectorAll<HTMLButtonElement>('.om-sa-file-row-trigger')].find(
    el => el.title === 'assets/cover.png',
  )!;
  await act(async () => coverBtn.click());
  await flush();
  const imgPreview = card.querySelector<HTMLImageElement>('.om-sa-file-preview-img');
  expect(imgPreview?.getAttribute('src')).toBe('/motion-api/games/game-9/play/assets/cover.png');

  // Clicking "Open in Code Viewer" invokes callback with index.html
  const openViewerBtn = [...card.querySelectorAll<HTMLButtonElement>('.om-sa-file-copy-btn')].find(
    btn => btn.getAttribute('aria-label') === 'Open in Code Viewer' && btn.closest('.om-sa-file-change-row')?.textContent?.includes('index.html'),
  )!;
  expect(openViewerBtn).toBeTruthy();
  await act(async () => openViewerBtn.click());
  await flush();
  expect(onOpenChangedFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'index.html', artifactId: 'game:game-9' }));

  // Project directory footer button copies canonical directory
  const dirFootBtn = card.querySelector<HTMLButtonElement>('.om-sa-files-dir-btn')!;
  expect(dirFootBtn.textContent).toContain('/tmp/workspace/games/game-9');
  await act(async () => dirFootBtn.click());
  expect(onCopyText).toHaveBeenCalledWith('/tmp/workspace/games/game-9');

  // Card header toggles full collapse
  const cardHeadBtn = card.querySelector<HTMLButtonElement>('.om-sa-files-changed-head-btn')!;
  await act(async () => cardHeadBtn.click());
  await flush();
  expect(card.querySelector('.om-sa-files-changed-list')).toBeNull();
});

it('SuperAgentWorkspace shows task project directory in header and opens changed file in Code Viewer', async () => {
  const GAME_TREE_CHAT_ID = '22222222-2222-4222-8222-222222222222';
  const chatPayload: SuperAgentChat = {
    id: GAME_TREE_CHAT_ID,
    title: 'Neon Runner',
    intent: 'game',
    engine: 'antigravity',
    permissionMode: 'auto',
    projectDir: '/tmp/data/games/game-neon-1',
    projectKind: 'game',
    createdAt: 1000,
    updatedAt: 5000,
    state: 'idle',
    artifacts: [
      {
        id: 'game:game-neon-1',
        kind: 'game-project',
        title: 'Neon Runner',
        projectId: 'game-neon-1',
        url: '/motion-api/games/game-neon-1/play/index.html',
        revision: 'rev-1',
        createdAt: 2000,
        updatedAt: 3000,
      },
    ],
    activeArtifactId: 'game:game-neon-1',
    turnChangedFiles: {
      u1: [
        { action: 'create', path: 'index.html', addedLines: 5, diffPreview: '+<!doctype html>', artifactId: 'game:game-neon-1' },
        { action: 'create', path: 'style.css', addedLines: 3, diffPreview: '+.hud { color: red; }', artifactId: 'game:game-neon-1' },
      ],
    },
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Create Neon Runner', createdAt: 1000 },
      { id: 'a1', role: 'assistant', text: 'Ready!', createdAt: 4000, status: 'completed' },
    ],
  };

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'antigravity', label: 'Antigravity', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({ localDirectAvailable: true, defaultRuntimeId: 'local:direct', runtimes: [] });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({
        counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0, workflows: 0, models: 0, games: 1 },
        items: [],
        generatedAt: Date.now(),
      });
    }
    if (url === `${SUPER_AGENT_API}/chats`) {
      return json({ conversations: [{ ...chatPayload, artifactCount: 1, messageCount: 2 }] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${GAME_TREE_CHAT_ID}`) {
      return json({ conversation: chatPayload });
    }
    if (url.includes('/motion-api/games/catalog')) {
      return json({ games: [{ id: 'game-neon-1', title: 'Neon Runner', status: 'ready', source: 'mine', genre: 'arcade', multiplayer: false }] });
    }
    if (url.includes('/motion-api/games/game-neon-1/files')) {
      return json({ files: [{ path: 'index.html', bytes: 64 }, { path: 'style.css', bytes: 42 }] });
    }
    if (url.includes('/motion-api/games/game-neon-1/play/style.css')) {
      return new Response('.hud { color: red; }', { status: 200, headers: { 'Content-Type': 'text/css' } });
    }
    if (url.includes('/motion-api/games/game-neon-1/play/index.html')) {
      return new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={GAME_TREE_CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  const dirHeaderBtn = container.querySelector<HTMLButtonElement>('.om-sa-head-dir-btn')!;
  expect(dirHeaderBtn).toBeTruthy();
  expect(dirHeaderBtn.textContent).toContain('games/game-neon-1');
  await act(async () => dirHeaderBtn.click());
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith('/tmp/data/games/game-neon-1');

  // Expand collapsed changed-files summary on creative game turn, then click Open in Code Viewer on style.css
  const filesHeadBtn = container.querySelector<HTMLButtonElement>('.om-sa-files-changed-head-btn')!;
  expect(filesHeadBtn.getAttribute('aria-expanded')).toBe('false');
  await act(async () => filesHeadBtn.click());
  await flush();

  const openStyleBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-file-copy-btn')].find(
    btn => btn.getAttribute('aria-label') === 'Open in Code Viewer' && btn.closest('.om-sa-file-change-row')?.textContent?.includes('style.css'),
  )!;
  expect(openStyleBtn).toBeTruthy();
  await act(async () => openStyleBtn.click());
  await flush();
  await flush();
  await flush();

  const selectedTab = [...container.querySelectorAll<HTMLElement>('.om-sa-code-file-row')].find(
    el => el.getAttribute('aria-selected') === 'true',
  );
  expect(selectedTab?.textContent).toContain('style.css');
  expect(container.textContent).toContain('.hud { color: red; }');
});

function setupDesignStudioMocks({ assetLoadFailures = 0, extraVideoAssets = 0, assetPageFailures = 0 } = {}) {
  const createdChats: any[] = [];
  const turnBodies: any[] = [];
  let chatCounter = 0;

  const designItems = [
    {
      id: 'tpl-proto-1',
      kind: 'design-template',
      title: 'Fintech Interactive Landing',
      subtitle: 'prototype',
      scenario: 'prototype',
      previewUrl: '/motion-api/design/catalog/templates/tpl-proto-1/preview/index.html',
      tags: ['saas', 'landing'],
    },
    {
      id: 'tpl-mobile-1',
      kind: 'design-template',
      title: 'Fitness Tracker App',
      subtitle: 'mobile-app',
      scenario: 'mobile-app',
      previewUrl: '/motion-api/design/catalog/templates/tpl-mobile-1/preview/index.html',
      tags: ['mobile', 'health'],
    },
    {
      id: 'tpl-deck-1',
      kind: 'design-template',
      title: 'Series A Pitch Deck',
      subtitle: 'deck',
      scenario: 'deck',
      previewUrl: '/motion-api/design/catalog/templates/tpl-deck-1/preview/index.html',
      tags: ['pitch', 'slides'],
    },
    {
      id: 'tpl-doc-1',
      kind: 'design-template',
      title: 'Executive Finance Report',
      subtitle: 'document',
      scenario: 'document',
      previewUrl: '/motion-api/design/catalog/templates/tpl-doc-1/preview/index.html',
      tags: ['report', 'a4'],
    },
    {
      id: 'tpl-clone-1',
      kind: 'design-template',
      title: 'Developer Docs Clone',
      subtitle: 'web-clone',
      scenario: 'web-clone',
      previewUrl: '/motion-api/design/catalog/templates/tpl-clone-1/preview/index.html',
      tags: ['docs', 'clone'],
    },
    {
      id: 'tpl-live-1',
      kind: 'design-template',
      title: 'Live Sales Telemetry',
      subtitle: 'live-artifact',
      scenario: 'live-artifact',
      previewUrl: '/motion-api/design/catalog/templates/tpl-live-1/preview/index.html',
      tags: ['kpi', 'data'],
    },
    {
      id: 'tpl-webgl-1',
      kind: 'design-template',
      title: '3D Shader Stage',
      subtitle: 'webgl',
      scenario: 'webgl',
      previewUrl: '/motion-api/design/catalog/templates/tpl-webgl-1/preview/index.html',
      tags: ['shader', '3d'],
    },
  ];
  const designProjects = [
    {
      id: 'dproj-custom-1',
      kind: 'design-project',
      title: 'My Custom Landing',
      subtitle: 'prototype',
      scenario: 'prototype',
      previewUrl: '/motion-api/design/raw/dproj-custom-1/index.html',
    },
  ];
  const brandKits = [
    {
      id: 'catalog:vercel',
      kind: 'brand-kit',
      title: 'Vercel',
      subtitle: 'Developer Tools · Official Brand Kit',
      swatches: ['#000000', '#ffffff'],
    },
  ];
  const designSkills = [
    {
      id: 'design-editorial',
      kind: 'design-skill',
      title: 'Editorial Layout Skill',
      subtitle: 'document',
      scenario: 'document',
    },
  ];
  const assets = [
    {
      id: 'asset-poster-1',
      kind: 'asset',
      title: 'Product Hero Poster',
      subtitle: 'image',
      modality: 'image',
      versionId: 'v1',
      previewUrl: '/motion-api/assets/asset-poster-1/versions/v1/media',
    },
    {
      id: 'asset-clip-1',
      kind: 'asset',
      title: 'Product Video',
      modality: 'video',
      versionId: 'v1',
      previewUrl: '/motion-api/assets/asset-clip-1/versions/v1/file',
    },
    ...Array.from({ length: extraVideoAssets }, (_, index) => ({
      id: `extra-video-${index + 1}`,
      kind: 'asset',
      title: `Extra Video ${index + 1}`,
      modality: 'video',
    })),
  ];

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({
        agents: [
          {
            id: 'codex',
            label: 'Codex',
            icon: 'codex',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }],
          },
        ],
      });
    }
    if (url.startsWith('/motion-api/agent-runtimes')) {
      return json({
        runtimes: [
          {
            id: 'local-direct',
            kind: 'local-direct',
            name: 'This computer',
            status: 'online',
            agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
            runnableAgentIds: ['codex'],
          },
        ],
      });
    }
    if (url === '/motion-api/models/capabilities') {
      return json({
        providers: [{ id: 'openai', ready: true, configured: true }],
        routes: { image: 'openai:gpt-image-1.5' },
      });
    }
    if (url.startsWith('/motion-api/models')) {
      return json({
        models: [
          {
            id: 'openai:gpt-image-1.5',
            provider: 'openai',
            modelId: 'gpt-image-1.5',
            label: 'GPT Image 1.5',
            modality: 'image',
            mode: 'text-to-image',
            source: 'builtin',
            supportsImageReference: true,
          },
        ],
        nextOffset: null,
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      const parsed = new URL(url, 'http://localhost');
      const kind = parsed.searchParams.get('kind');
      if (kind === 'asset' && assetLoadFailures > 0) {
        assetLoadFailures -= 1;
        return json({ error: 'Resource fetch failed' }, 503);
      }
      if (kind === 'asset') {
        const offset = Number(parsed.searchParams.get('offset') ?? 0);
        if (offset && assetPageFailures > 0) {
          assetPageFailures -= 1;
          return json({ error: 'Resource fetch failed' }, 503);
        }
        const modality = parsed.searchParams.get('modality');
        const query = parsed.searchParams.get('query') ?? '';
        const limit = Number(parsed.searchParams.get('limit') ?? 60);
        const matches = assets.filter(asset => (!modality || asset.modality === modality) && asset.title.toLowerCase().includes(query));
        return json({
          counts: sampleResources.counts,
          items: matches.slice(offset, offset + limit),
          assetPage: { total: matches.length, nextOffset: offset + limit < matches.length ? offset + limit : null },
          generatedAt: Date.now(),
        });
      }
      const items = kind === 'design-template'
        ? designItems
        : kind === 'design-project'
          ? designProjects
          : kind === 'brand-kit'
            ? brandKits
            : kind === 'design-skill'
              ? designSkills
              : [...designItems, ...designProjects, ...brandKits, ...designSkills, ...assets];
      return json({ counts: sampleResources.counts, items, generatedAt: Date.now() });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      chatCounter += 1;
      const chat: SuperAgentChat = {
        id: `dddd0000-0000-0000-0000-00000000000${chatCounter}`,
        title: 'Design Task',
        intent: body.intent ?? 'design',
        engine: 'codex',
        model: 'gpt-5',
        permissionMode: 'on-request',
        createdAt: 1000,
        updatedAt: 1000,
        state: 'idle',
        messages: [],
        artifacts: [],
        approvals: [],
      };
      createdChats.push({ body, chat });
      return json({ conversation: chat });
    }
    const turnMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/([^/]+)/turn$`));
    if (turnMatch && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      const found = createdChats.find(c => c.chat.id === turnMatch[1])?.chat ?? { ...sampleChat, id: turnMatch[1], intent: 'design', state: 'running', artifacts: [], approvals: [], messages: [] };
      return json({
        conversation: {
          ...found,
          state: 'running',
          messages: [{ id: 'u-1', role: 'user', text: body.text, createdAt: 2000 }],
        },
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/chats/`)) {
      const id = url.split('/').pop();
      const found = createdChats.find(c => c.chat.id === id)?.chat;
      if (found) return json({ conversation: found });
    }
    return json({});
  }) as any;

  return { createdChats, turnBodies };
}

it('enters Design Studio from starter card with all 8 modules, floating option pills, synchronized showcase tabs, and search filtering', async () => {
  setupDesignStudioMocks({ assetLoadFailures: 1 });
  const flushMore = async () => {
    await flush();
    await flush();
  };

  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flushMore();

    const designCard = [...container.querySelectorAll('.om-sa-starter-card')].find(
      b => b.textContent?.includes('Design Studio'),
    ) as HTMLButtonElement;
    expect(designCard).toBeTruthy();
    await act(async () => designCard.click());
    await flushMore();

    // All 8 Design Studio modules appear in the hero switcher with Image design first & active by default
    expect(container.textContent).toContain('Design anything, from visuals to live HTML');
    const moduleLabels = [...container.querySelectorAll('.om-sa-design-module-card')].map(el => el.textContent?.trim());
    expect(moduleLabels).toEqual([
      'Image design',
      'Mobile App',
      'Slide deck',
      'Website clone',
      'Live artifact',
      'Prototype',
      'Document',
      'WebGL',
    ]);

    // Default active module is Image design with integrated in-composer controls
    const activeDeckCard = container.querySelector('.om-sa-design-deck .om-sa-design-module-card[data-active]');
    expect(activeDeckCard?.textContent?.trim()).toBe('Image design');
    const innerHead = container.querySelector('.om-sa-composer .om-sa-design-inner-head')!;
    const footerControls = container.querySelector('.om-sa-composer .om-sa-design-footer-controls')!;
    expect(innerHead).toBeTruthy();
    expect(footerControls).toBeTruthy();
    expect(innerHead.textContent).toContain('Image design');
    expect(footerControls.textContent).toContain('Text to image');
    expect(footerControls.textContent).toContain('GPT Image 1.5');
    expect(footerControls.textContent).toContain('Options');
    expect(container.querySelector('.om-sa-mode-ideas[data-design-strip]')?.textContent).toContain('Try:');
    expect(container.querySelector('.om-sa-showcase-tabs')?.textContent).toContain('All image scenes');

    const imageTabs = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')];
    const brandTab = imageTabs.find(tab => tab.textContent?.startsWith('Brand Kits'))!;
    const assetTab = imageTabs.find(tab => tab.textContent?.startsWith('Workspace Assets'))!;
    const badge = (tab: HTMLButtonElement) => tab.querySelector('.om-sa-tab-count')?.textContent;
    expect(badge(brandTab)).toBe('1');
    expect(badge(assetTab)).toBeUndefined();
    await act(async () => assetTab.click());
    const imageGrid = container.querySelector('.om-sa-showcase-grid')!;
    expect(imageGrid.textContent).toContain('Could not load workspace resources');
    const retry = [...imageGrid.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Retry')!;
    await act(async () => retry.click());
    await flushMore();
    expect(badge(assetTab)).toBe('1');
    expect(imageGrid.textContent).toContain('Product Hero Poster');
    expect(imageGrid.textContent).not.toContain('Product Video');

    const imageSearch = container.querySelector<HTMLInputElement>('input[aria-label="Filter templates…"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(imageSearch, 'Vercel');
      imageSearch.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await vi.waitFor(() => expect(badge(assetTab)).toBe('0'));
    expect(badge(brandTab)).toBe('1');
    expect(imageGrid.textContent).toContain('No matching resources found');
    await act(async () => brandTab.click());
    expect(imageGrid.textContent).toContain('Vercel');

    // Switching to Prototype switches top bar to HTML Design pills & filters to Prototype templates (?thumb=1)
    const protoCard = [...container.querySelectorAll('.om-sa-design-module-card')].find(
      el => el.textContent?.trim() === 'Prototype',
    ) as HTMLButtonElement;
    await act(async () => protoCard.click());
    await flushMore();

    expect(container.querySelector('.om-sa-composer .om-sa-design-inner-head')?.textContent).toContain('Prototype');
    const htmlFooter = container.querySelector('.om-sa-composer .om-sa-design-footer-controls')!;
    expect(htmlFooter.textContent).toContain('Responsive');
    expect(htmlFooter.textContent).toContain('Style & Theme');
    expect(htmlFooter.textContent).toContain('Options');
    expect(container.textContent).toContain('Fintech Interactive Landing');
    expect(container.textContent).not.toContain('3D Shader Stage');
    expect(container.querySelector('.om-sa-showcase-iframe-wrap .om-design-card-thumb iframe')?.getAttribute('src')).toContain('?thumb=1');

    // Switching to WebGL via the module strip updates top bar, placeholder, quick ideas, and showcase cards
    const webglCard = [...container.querySelectorAll('.om-sa-design-module-card')].find(
      el => el.textContent?.trim() === 'WebGL',
    ) as HTMLButtonElement;
    await act(async () => webglCard.click());
    await flushMore();

    expect(container.querySelector('.om-sa-composer .om-sa-design-inner-head')?.textContent).toContain('WebGL');
    expect(container.querySelector('.om-sa-composer .om-sa-design-footer-controls')?.textContent).toContain('Particle field · Pointer');
    expect(getComposerEditor(container).getAttribute('data-placeholder')).toContain('WebGL');
    expect(container.textContent).toContain('Reactive particle hero');
    expect(container.textContent).toContain('3D Shader Stage');
    expect(container.textContent).not.toContain('Fintech Interactive Landing');

    // Switching back to All templates and filtering by search input narrows visible items
    const allTab = [...container.querySelectorAll('.om-sa-showcase-tab')].find(
      el => el.textContent?.includes('All templates'),
    ) as HTMLButtonElement;
    await act(async () => allTab.click());
    await flushMore();

    const searchInput = container.querySelector<HTMLInputElement>('input[aria-label="Filter templates…"]')!;
    expect(searchInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(searchInput, 'Sales Telemetry');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    expect(container.textContent).toContain('Live Sales Telemetry');
    expect(container.textContent).not.toContain('3D Shader Stage');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('switches HTML Design modules via floating pill dropdown and updates contextual viewport/slides/doc/URL pills', async () => {
  setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
          requestedDesignModule="prototype"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  const innerHead = container.querySelector('.om-sa-composer .om-sa-design-inner-head')!;
  const footerControls = () => container.querySelector('.om-sa-composer .om-sa-design-footer-controls')!;
  const pickModule = async (currentPillText: string, nextModuleLabel: string) => {
    const trigger = [...innerHead.querySelectorAll('button')].find(b => b.textContent?.includes(currentPillText)) as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    await act(async () => trigger.click());
    await flush();
    const row = [...document.querySelectorAll('.om-sa-game-choice-row')].find(
      b => b.querySelector('strong')?.textContent === nextModuleLabel,
    ) as HTMLButtonElement;
    expect(row).toBeTruthy();
    await act(async () => row.click());
    await flushMore();
  };

  // Mobile App -> automatically selects Mobile viewport
  await pickModule('Prototype', 'Mobile App');
  expect(innerHead.textContent).toContain('Mobile App');
  expect(footerControls().textContent).toContain('Mobile');

  // Slide deck -> swaps Viewport pill for Slides · 8-12 pill
  await pickModule('Mobile App', 'Slide deck');
  expect(innerHead.textContent).toContain('Slide deck');
  expect(footerControls().textContent).toContain('Slides');
  expect(footerControls().textContent).not.toContain('Responsive');

  // Document -> shows A4 Portrait format pill
  await pickModule('Slide deck', 'Document');
  expect(innerHead.textContent).toContain('Document');
  expect(footerControls().textContent).toContain('A4 Portrait');

  // Website clone -> promotes Reference URL pill immediately beside module options + Faithful clone
  await pickModule('Document', 'Website clone');
  expect(innerHead.textContent).toContain('Website clone');
  const pillLabels = [...footerControls().querySelectorAll('.om-sa-composer-top-pill')].map(el => el.textContent?.trim());
  expect(pillLabels[0]).toContain('Reference URL');
  expect(pillLabels[1]).toContain('Faithful clone');

  // Live artifact -> shows KPI Dashboard pill
  await pickModule('Website clone', 'Live artifact');
  expect(innerHead.textContent).toContain('Live artifact');
  expect(footerControls().textContent).toContain('KPI Dashboard');
});

it('configures rich Image design scene/style/lighting/background options and sends clean visible prompts with hiddenInstructions', async () => {
  const { createdChats, turnBodies } = setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  // Default Design Studio entry opens on Image design with integrated composer controls
  const innerHead = container.querySelector('.om-sa-composer .om-sa-design-inner-head')!;
  const footerControls = container.querySelector('.om-sa-composer .om-sa-design-footer-controls')!;
  expect(container.querySelector('.om-sa-design-deck .om-sa-design-module-card[data-active]')?.textContent?.trim()).toBe('Image design');
  expect(innerHead.textContent).toContain('Image design');
  expect(footerControls.textContent).toContain('Text to image');
  expect(footerControls.textContent).toContain('GPT Image 1.5');
  expect(footerControls.textContent).toContain('Standard · 1×');
  expect(footerControls.textContent).toContain('Options');
  expect(container.querySelector('.om-sa-showcase-tabs')?.textContent).toContain('All image scenes');

  // Pick Image scene -> Relight
  const sceneTrigger = [...footerControls.querySelectorAll('button')].find(b => b.textContent?.includes('Text to image')) as HTMLButtonElement;
  await act(async () => sceneTrigger.click());
  await flush();
  const relightOption = [...document.querySelectorAll('.om-sa-game-choice-row')].find(
    b => b.querySelector('strong')?.textContent === 'Relight',
  ) as HTMLButtonElement;
  await act(async () => relightOption.click());
  await flushMore();
  expect(footerControls.textContent).toContain('Relight');

  // Pick Style & Mood inside Options -> Editorial + Neon + Transparent
  const optionsTrigger = [...footerControls.querySelectorAll('button')].find(b => b.textContent?.includes('Options')) as HTMLButtonElement;
  await act(async () => optionsTrigger.click());
  await flush();
  expect(document.body.textContent).toContain('Reference');
  expect(document.body.textContent).toContain('Brand Kit');
  for (const label of ['Editorial', 'Neon', 'Transparent']) {
    const pill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === label) as HTMLButtonElement;
    expect(pill).toBeTruthy();
    await act(async () => pill.click());
    await flush();
  }
  expect(footerControls.querySelector('.om-sa-design-option-dot')).toBeTruthy();

  await typeInComposer(getComposerEditor(container), 'Neon product hero artwork');
  await flush();
  const sendBtn = container.querySelector('button[aria-label="Send"]') as HTMLButtonElement;
  await act(async () => sendBtn.click());
  await flushMore();

  expect(createdChats[0]?.body?.intent).toBe('design');
  expect(turnBodies[0]?.mode).toBe('design');
  expect(turnBodies[0]?.text).toBe('Neon product hero artwork');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Mode: Design Studio · Image Artwork');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Scene: Relight');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Style: Editorial');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Lighting: Neon');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Background: Transparent');
  expect(turnBodies[0]?.hiddenInstructions).toContain('opendesign_capability_run');
  expect(container.querySelector('.om-sa-user-bubble')?.textContent).toBe('Neon product hero artwork');
});

it('submits HTML Design Website clone with Reference URL, attached template, and hidden design instructions', async () => {
  const { createdChats, turnBodies } = setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
          requestedDesignModule="web-clone"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  const refUrlTrigger = [...container.querySelectorAll('.om-sa-composer-top-pill')].find(
    b => b.textContent?.includes('Reference URL'),
  ) as HTMLButtonElement;
  expect(refUrlTrigger).toBeTruthy();
  await act(async () => refUrlTrigger.click());
  await flush();
  const urlInput = document.querySelector<HTMLInputElement>('.om-sa-mode-url-input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(urlInput, 'https://example.org/pricing');
    urlInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const applyBtn = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === 'Apply') as HTMLButtonElement;
  await act(async () => applyBtn.click());
  await flush();

  // Pick Style & Theme -> Bento + Dark
  const styleThemeBtn = [...container.querySelectorAll('.om-sa-composer-top-pill')].find(
    b => b.textContent?.includes('Style & Theme'),
  ) as HTMLButtonElement;
  expect(styleThemeBtn).toBeTruthy();
  await act(async () => styleThemeBtn.click());
  await flush();
  for (const label of ['Bento', 'Dark']) {
    const pill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === label) as HTMLButtonElement;
    expect(pill).toBeTruthy();
    await act(async () => pill.click());
    await flush();
  }

  // Attach the matching Design template card from the showcase
  const cloneCard = [...container.querySelectorAll('.om-sa-showcase-card')].find(
    el => el.textContent?.includes('Developer Docs Clone'),
  ) as HTMLButtonElement;
  expect(cloneCard).toBeTruthy();
  await act(async () => cloneCard.click());
  await flush();

  await typeInComposer(getComposerEditor(container), 'Rebuild pricing comparison section');
  await flush();
  const sendBtn = container.querySelector('button[aria-label="Send"]') as HTMLButtonElement;
  await act(async () => sendBtn.click());
  await flushMore();

  expect(createdChats[0]?.body?.intent).toBe('design');
  expect(turnBodies[0]?.mode).toBe('design');
  expect(turnBodies[0]?.text).toBe('Rebuild pricing comparison section');
  expect(turnBodies[0]?.attachments?.some((att: any) => att.id === 'tpl-clone-1')).toBe(true);
  expect(turnBodies[0]?.hiddenInstructions).toContain('scenario="web-clone"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Style: Bento');
  expect(turnBodies[0]?.hiddenInstructions).toContain('Theme: Dark');
  expect(turnBodies[0]?.hiddenInstructions).toContain('https://example.org/pricing');
  expect(turnBodies[0]?.hiddenInstructions).toContain('opendesign_project_write');
  expect(container.querySelector('.om-sa-user-bubble')?.textContent).toBe('Rebuild pricing comparison section');
});

it('preserves legacy website/deck/image requested modes, Explore more shortcuts, and design-template handoffs inside Design Studio', async () => {
  setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  const cases: Array<{ mode: 'website' | 'deck' | 'document' | 'image'; designModule?: 'webgl'; expectedCard: string }> = [
    { mode: 'website', expectedCard: 'Prototype' },
    { mode: 'deck', expectedCard: 'Slide deck' },
    { mode: 'document', expectedCard: 'Document' },
    { mode: 'image', expectedCard: 'Image design' },
  ];

  for (const item of cases) {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            requestedMode={item.mode}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flushMore();
    expect(container.querySelector('.om-sa-design-deck .om-sa-design-module-card[data-active]')?.textContent?.trim()).toBe(item.expectedCard);
  }

  // Queued handoff from Design Studio (WebGL template) opens Design Studio WebGL with attachment
  queueSuperAgentHandoff(buildSuperAgentHandoff(
    { kind: 'design-template', id: 'tpl-webgl-1', title: '3D Shader Stage', scenario: 'webgl' },
    { prompt: 'Customize 3D Shader Stage', autoSend: false },
  ));

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('WebGL');
  expect(container.querySelector('.om-sa-composer-chips')?.textContent).toContain('3D Shader Stage');
  expect(getComposerEditor(container).textContent).toContain('Customize 3D Shader Stage');
});

it('opens Design Studio Image design from Explore more -> Generate image', async () => {
  setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  const moreBtn = container.querySelector<HTMLButtonElement>('.om-sa-starter-card-more')!;
  expect(moreBtn).toBeTruthy();
  await act(async () => moreBtn.click());
  await flushMore();

  const imageStarter = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-more-menu .om-sa-more-item')].find(
    el => el.textContent?.includes('Generate image'),
  )!;
  expect(imageStarter).toBeTruthy();
  await act(async () => imageStarter.click());
  await flushMore();

  expect(container.querySelector('.om-sa-design-deck .om-sa-design-module-card[data-active]')?.textContent?.trim()).toBe('Image design');
  expect(container.querySelector('.om-sa-composer .om-sa-design-inner-head')?.textContent).toContain('Image design');
  expect(container.querySelector('.om-sa-showcase-tabs')?.textContent).toContain('All image scenes');
});

it('docks pending approvals above the locked composer and keeps failed tool steps collapsed by default', async () => {
  clearSuperAgentCache();
  const DOCK_CHAT_ID = '22222222-2222-4222-8222-222222222222';
  let currentChat: SuperAgentChat = {
    id: DOCK_CHAT_ID,
    title: 'Witch Artwork',
    intent: 'image',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'waiting',
    messages: [
      { id: 'u-1', role: 'user', text: 'Generate witch artwork', createdAt: 1001 },
      {
        id: 'r-1',
        role: 'reasoning',
        text: 'Inspecting workspace media provider configuration.',
        durationMs: 2200,
        createdAt: 1002,
      },
      {
        id: 't-fail-1',
        role: 'tool',
        text: 'Generated media',
        createdAt: 1003,
        toolEvent: {
          id: 'tool-fail-1',
          category: 'tool',
          label: 'Generated media',
          summary: 'project',
          status: 'failed',
          inputPreview: '{"prompt":"Sparks and Young Witch"}',
          outputPreview: 'Timed out',
        },
      },
    ],
    artifacts: [],
    approvals: [
      {
        id: 'appr-dock-1',
        kind: 'mcp',
        title: 'Generate image',
        detail: 'nano-banana-2-lite',
      },
      {
        id: 'appr-dock-2',
        kind: 'command',
        title: 'Run verification script',
        detail: 'npm run check',
      },
    ],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({
        counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0, workflows: 0, models: 0, games: 0 },
        items: [],
        generatedAt: Date.now(),
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({
        conversations: [{
          id: currentChat.id,
          title: currentChat.title,
          intent: currentChat.intent,
          engine: currentChat.engine,
          createdAt: currentChat.createdAt,
          updatedAt: currentChat.updatedAt,
          state: currentChat.state,
          messageCount: currentChat.messages.length,
          approvalCount: currentChat.approvals.length,
        }],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${DOCK_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${DOCK_CHAT_ID}/approve` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      const remaining = currentChat.approvals.filter(item => item.id !== body.approvalId);
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        state: remaining.length > 0 ? 'waiting' : 'idle',
        approvals: remaining,
      };
      return json({ conversation: currentChat });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={DOCK_CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-tool-row')).toBeTruthy();
  }, { timeout: 5000 });

  // Failed tool steps default collapsed and toggle cleanly via .om-sa-tool-trigger
  const toolRow = container.querySelector('.om-sa-tool-row')!;
  const toolTrigger = toolRow.querySelector<HTMLButtonElement>('.om-sa-tool-trigger')!;
  expect(toolRow.hasAttribute('data-open')).toBe(false);
  expect(toolRow.querySelector('.om-sa-tool-body')).toBeNull();
  expect(toolTrigger.getAttribute('aria-expanded')).toBe('false');

  await act(async () => toolTrigger.click());
  expect(toolRow.getAttribute('data-open')).toBe('true');
  expect(toolTrigger.getAttribute('aria-expanded')).toBe('true');
  expect(toolRow.querySelector('.om-sa-tool-body')?.textContent).toContain('Sparks and Young Witch');

  await act(async () => toolTrigger.click());
  expect(toolRow.hasAttribute('data-open')).toBe(false);
  expect(toolRow.querySelector('.om-sa-tool-body')).toBeNull();

  // Pending approvals render inside .om-sa-composer-wrap .om-sa-approval-dock (not inside .om-sa-messages)
  expect(container.querySelector('.om-sa-messages .om-sa-approval')).toBeNull();
  expect(container.querySelectorAll('.om-sa-composer-wrap .om-sa-approval-dock .om-sa-approval')).toHaveLength(2);
  expect(container.querySelector('.om-sa-head-status-badge[data-state="waiting"]')?.textContent).toBe('Approval needed');

  const composer = container.querySelector('.om-sa-composer')!;
  expect(composer.getAttribute('data-approval-pending')).toBe('true');
  expect(composer.querySelector('.om-sa-composer-approval-notice')?.textContent).toContain(
    'Confirm 2 pending actions above before sending your next message',
  );
  const editor = getComposerEditor(container);
  expect(editor.getAttribute('aria-disabled')).toBe('true');
  expect(editor.getAttribute('contenteditable')).toBe('false');
  expect(editor.getAttribute('data-placeholder')).toBe('Confirm or decline the pending action above to continue…');
  const attachBtn = composer.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!;
  expect(attachBtn.disabled).toBe(true);

  // Approve first pending action -> 1 remaining pending approval
  const approveFirst = [...container.querySelectorAll('.om-sa-approval-dock button')].find(
    b => b.textContent?.trim() === 'Approve',
  ) as HTMLButtonElement;
  await act(async () => approveFirst.click());
  await flush();

  expect(container.querySelectorAll('.om-sa-composer-wrap .om-sa-approval-dock .om-sa-approval')).toHaveLength(1);
  expect(composer.querySelector('.om-sa-composer-approval-notice')?.textContent).toContain(
    'Confirm the pending action above before sending your next message',
  );
  expect(editor.getAttribute('aria-disabled')).toBe('true');

  // Approve final pending action -> returns to idle and unlocks composer
  const approveSecond = [...container.querySelectorAll('.om-sa-approval-dock button')].find(
    b => b.textContent?.trim() === 'Approve',
  ) as HTMLButtonElement;
  await act(async () => approveSecond.click());
  await flush();

  expect(container.querySelector('.om-sa-composer-wrap .om-sa-approval-dock')).toBeNull();
  expect(container.querySelector('.om-sa-approval')).toBeNull();
  expect(composer.hasAttribute('data-approval-pending')).toBe(false);
  expect(composer.querySelector('.om-sa-composer-approval-notice')).toBeNull();
  expect(editor.hasAttribute('aria-disabled')).toBe(false);
  expect(editor.getAttribute('contenteditable')).toBe('true');
  expect(editor.getAttribute('data-placeholder')).not.toBe('Confirm or decline the pending action above to continue…');
  expect(attachBtn.disabled).toBe(false);
});

async function setupMultimodalSsotMocks() {
  const { builtinModels } = await import('../../../gateway/catalog');
  const { generationOptions } = await import('../../../shared/generation-options');
  const { invalidateGatewayCache } = await import('../motion/gatewayClient');
  invalidateGatewayCache();

  const models = builtinModels
    .filter(m =>
      [
        'atlascloud:google/nano-banana-2/text-to-image',
        'fal:fal-ai/flux/schnell',
        'codex:image-generation',
        'atlascloud:bytedance/seedance-2.0/text-to-video',
        'fal:fal-ai/wan/v2.2-a14b/text-to-video',
        'atlascloud:suno/chirp-v4',
        'fal:fal-ai/kokoro/american-english',
        'fal:fal-ai/elevenlabs/sound-effects/v2',
      ].includes(m.id),
    )
    .map(m => ({ ...m, generationOptions: generationOptions(m) }));

  const createdChats: Array<{ body: any; chat: SuperAgentChat }> = [];
  const turnBodies: any[] = [];
  let chatCounter = 0;

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url === '/motion-api/models/capabilities') {
      return json({
        providers: [
          { id: 'atlascloud', ready: true, configured: true },
          { id: 'fal', ready: true, configured: true },
          { id: 'codex', ready: true, configured: true },
        ],
        routes: {
          image: 'atlascloud:google/nano-banana-2/text-to-image',
          video: 'atlascloud:bytedance/seedance-2.0/text-to-video',
          audio: 'atlascloud:suno/chirp-v4',
        },
      });
    }
    if (url.startsWith('/motion-api/models')) {
      return json({ models, nextOffset: null });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({
        counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 3, workflows: 0, models: models.length, games: 0 },
        items: [],
        generatedAt: Date.now(),
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      chatCounter += 1;
      const chat: SuperAgentChat = {
        id: `eeee0000-0000-0000-0000-00000000000${chatCounter}`,
        title: 'SSOT Task',
        intent: body.intent ?? 'image',
        engine: 'codex',
        model: 'gpt-5',
        permissionMode: 'on-request',
        createdAt: 1000,
        updatedAt: 1000,
        state: 'idle',
        messages: [],
        artifacts: [],
        approvals: [],
      };
      createdChats.push({ body, chat });
      return json({ conversation: chat });
    }
    const turnMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/([^/]+)/turn$`));
    if (turnMatch && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      const found = createdChats.find(c => c.chat.id === turnMatch[1])?.chat;
      return json({
        conversation: {
          ...(found ?? { id: turnMatch[1], title: 'SSOT', intent: 'image', engine: 'codex', permissionMode: 'on-request', createdAt: 1000, updatedAt: 1000, artifacts: [], approvals: [] }),
          state: 'running',
          messages: [{ id: 'u-1', role: 'user', text: body.text, createdAt: 2000 }],
        },
      });
    }
    return json({});
  }) as any;

  return { createdChats, turnBodies };
}

it('drives Image SSOT model switching, collapsible advanced parameters, parameter migration, and structured Agent submission', async () => {
  const { turnBodies } = await setupMultimodalSsotMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="design"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  const topBar = container.querySelector('.om-sa-design-footer-controls') ?? container.querySelector('.om-sa-composer-top-bar')!;
  expect(topBar.textContent).toContain('Nano Banana 2');

  // Switch model to FLUX Schnell and verify SSOT primary pill adapts to FLUX output count
  const modelTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Nano Banana 2')) as HTMLButtonElement;
  await act(async () => modelTrigger.click());
  await flush();
  const fluxRow = [...document.querySelectorAll('.om-sa-mode-model-row')].find(el => el.textContent?.includes('FLUX Schnell')) as HTMLButtonElement;
  expect(fluxRow).toBeTruthy();
  await act(async () => fluxRow.click());
  await flushMore();

  // Check the FLUX Schnell count bounds, then set PNG and Seed in Advanced parameters.
  const paramTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('1×')) as HTMLButtonElement;
  expect(paramTrigger).toBeTruthy();
  await act(async () => paramTrigger.click());
  await flush();

  const outputCount = document.querySelector<HTMLInputElement>('input[type="number"][aria-label="Output count"]');
  expect(outputCount?.min).toBe('1');
  expect(outputCount?.max).toBe('4');
  expect(outputCount?.step).toBe('1');

  const advDetails = document.querySelector('details.om-sa-adv-params') as HTMLDetailsElement;
  expect(advDetails).toBeTruthy();
  expect(advDetails.open).toBe(false);
  const advSummary = advDetails.querySelector('summary')!;
  await act(async () => advSummary.click());
  await flush();

  const pngPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === 'png') as HTMLButtonElement;
  expect(pngPill).toBeTruthy();
  await act(async () => pngPill.click());
  await flush();

  const seedInput = document.querySelector('input[type="number"][aria-label="Seed"]') as HTMLInputElement;
  expect(seedInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(seedInput, '123');
    seedInput.dispatchEvent(new Event('input', { bubbles: true }));
    seedInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();

  // Close Parameters popover & switch back to Nano Banana 2 -> output_format='png' & seed=123 migrate via SSOT standardKey!
  await act(async () => paramTrigger.click());
  await flush();
  const fluxTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('FLUX Schnell')) as HTMLButtonElement;
  await act(async () => fluxTrigger.click());
  await flush();
  const nanoRow = [...document.querySelectorAll('.om-sa-mode-model-row')].find(el => el.textContent?.includes('Nano Banana 2')) as HTMLButtonElement;
  await act(async () => nanoRow.click());
  await flushMore();

  expect(topBar.querySelector('.om-sa-param-badge')?.textContent).toBe('+2');

  await typeInComposer(getComposerEditor(container), 'Studio lighting watch render');
  await flush();
  await act(async () => (container.querySelector('button[aria-label="Send"]') as HTMLButtonElement).click());
  await flushMore();

  expect(turnBodies[0]?.hiddenInstructions).toContain('model="atlascloud:google/nano-banana-2/text-to-image"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"output_format":"png"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"seed":123');
});

it('drives AI Video SSOT engine switch, choice constraints, advanced parameters, and submission', async () => {
  const { turnBodies } = await setupMultimodalSsotMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="media"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  const topBar = container.querySelector('.om-sa-composer-top-bar')!;
  expect(topBar.textContent).toContain('AI Video');

  // Switch Engine -> Motion graphics and back -> AI Video
  const engineTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('AI Video')) as HTMLButtonElement;
  await act(async () => engineTrigger.click());
  await flush();
  const motionChoice = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.includes('Motion graphics')) as HTMLButtonElement;
  await act(async () => motionChoice.click());
  await flushMore();
  expect(topBar.textContent).toContain('Motion graphics');

  const motionEngineTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Motion graphics')) as HTMLButtonElement;
  await act(async () => motionEngineTrigger.click());
  await flush();
  const aiVideoChoice = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.includes('AI Video')) as HTMLButtonElement;
  await act(async () => aiVideoChoice.click());
  await flushMore();

  expect(topBar.textContent).toContain('Seedance 2.0');
  expect(topBar.textContent).toContain('First frame');

  // Open Seedance Parameters popover: select 4k resolution (enforces ratio='16:9') + Advanced Bitrate='high'
  const paramTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Audio')) as HTMLButtonElement;
  expect(paramTrigger).toBeTruthy();
  await act(async () => paramTrigger.click());
  await flush();

  const fourKPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === '4k') as HTMLButtonElement;
  await act(async () => fourKPill.click());
  await flush();

  const advSummary = document.querySelector('details.om-sa-adv-params summary')!;
  await act(async () => advSummary.click());
  await flush();
  const highBitrate = [...document.querySelectorAll('.om-sa-adv-body .om-sa-popover-pill')].find(
    b => b.textContent?.trim().toLowerCase() === 'high',
  ) as HTMLButtonElement;
  expect(highBitrate).toBeTruthy();
  await act(async () => highBitrate.click());
  await flush();

  await typeInComposer(getComposerEditor(container), 'Aerial drone shot of ocean cliffs');
  await flush();
  await act(async () => (container.querySelector('button[aria-label="Send"]') as HTMLButtonElement).click());
  await flushMore();

  expect(turnBodies[0]?.hiddenInstructions).toContain('modality="video"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('model="atlascloud:bytedance/seedance-2.0/text-to-video"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"resolution":"4k"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"ratio":"16:9"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"bitrate_mode":"high"');
});

it('drives Audio SSOT sub-type switching, speech model parameters, and Voiceover submission', async () => {
  const { turnBodies } = await setupMultimodalSsotMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="audio"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  const topBar = container.querySelector('.om-sa-composer-top-bar')!;
  expect(topBar.textContent).toContain('Music');

  // Explicitly choose Suno v4 under Music, then switch Audio type -> Sound FX: incompatible Suno v4 resets to SFX model
  const audioModelTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Suno')) as HTMLButtonElement;
  expect(audioModelTrigger).toBeTruthy();
  await act(async () => audioModelTrigger.click());
  await flush();
  const sunoRow = [...document.querySelectorAll('.om-sa-mode-model-row')].find(el => el.textContent?.includes('Suno')) as HTMLButtonElement;
  expect(sunoRow).toBeTruthy();
  await act(async () => sunoRow.click());
  await flushMore();

  const musicTypeTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Music')) as HTMLButtonElement;
  await act(async () => musicTypeTrigger.click());
  await flush();
  const sfxPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.includes('Sound FX')) as HTMLButtonElement;
  expect(sfxPill).toBeTruthy();
  await act(async () => sfxPill.click());
  await flushMore();

  expect(topBar.textContent).toContain('ElevenLabs Sound Effects');
  expect(topBar.textContent).not.toContain('Suno');

  // Switch Audio type -> Voiceover (prioritizes Kokoro)
  const audioTypeTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Sound FX')) as HTMLButtonElement;
  await act(async () => audioTypeTrigger.click());
  await flush();
  const voiceoverPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.includes('Voiceover')) as HTMLButtonElement;
  await act(async () => voiceoverPill.click());
  await flushMore();

  expect(topBar.textContent).toContain('Kokoro');

  // Open Voice pill and choose af_bella
  const voiceTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Heart')) as HTMLButtonElement;
  expect(voiceTrigger).toBeTruthy();
  await act(async () => voiceTrigger.click());
  await flush();
  const bellaPill = [...document.querySelectorAll('.om-sa-popover-pill')].find(b => b.textContent?.trim() === 'Bella') as HTMLButtonElement;
  await act(async () => bellaPill.click());
  await flush();

  // Open Parameters popover (only remaining field is advanced Speech speed -> auto-expanded)
  const paramTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Parameters')) as HTMLButtonElement;
  await act(async () => paramTrigger.click());
  await flush();
  const advDetails = document.querySelector('details.om-sa-adv-params') as HTMLDetailsElement;
  expect(advDetails.open).toBe(true);

  const speedInput = document.querySelector('input[type="number"][aria-label="Speech speed"]') as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(speedInput, '1.2');
    speedInput.dispatchEvent(new Event('input', { bubbles: true }));
    speedInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();

  await typeInComposer(getComposerEditor(container), 'Narrate product launch opener');
  await flush();
  await act(async () => (container.querySelector('button[aria-label="Send"]') as HTMLButtonElement).click());
  await flushMore();

  expect(turnBodies[0]?.hiddenInstructions).toContain('modality="audio"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('mode="text-to-speech"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('model="fal:fal-ai/kokoro/american-english"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"voice":"af_bella"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"speed":1.2');
});

it('defaults to Steer while running and flips to Queue on Ctrl/Cmd+Enter', async () => {
  clearSuperAgentCache();
  localStorage.removeItem('hf-studio-ui-preferences');
  setFollowUpBehavior('steer');
  const STEER_CHAT_ID = '33333333-3333-4333-8333-333333333333';
  const turnBodies: any[] = [];
  const queueBodies: any[] = [];
  let currentChat: SuperAgentChat = {
    id: STEER_CHAT_ID,
    title: 'Active Task',
    intent: 'coding',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [{ id: 'u1', role: 'user', text: 'Initial running prompt', createdAt: 1001 }],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json({ counts: { assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0, skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0 }, items: [], generatedAt: Date.now() });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [{ id: currentChat.id, title: currentChat.title, intent: currentChat.intent, engine: currentChat.engine, createdAt: 1000, updatedAt: currentChat.updatedAt, state: currentChat.state, artifactCount: 0, messageCount: currentChat.messages.length }] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${STEER_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${STEER_CHAT_ID}/turn` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        state: 'running',
        messages: [...currentChat.messages, { id: `u-${turnBodies.length + 1}`, role: 'user', text: body.text, createdAt: Date.now() }],
      };
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${STEER_CHAT_ID}/queue` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      queueBodies.push(body);
      const qId = `q-${queueBodies.length}`;
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        queuedMessages: [
          ...(currentChat.queuedMessages ?? []),
          { id: qId, requestId: body.requestId, text: body.text, createdAt: Date.now(), updatedAt: Date.now() },
        ],
      };
      return json({ conversation: currentChat });
    }
    return json({});
  }) as any;

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={STEER_CHAT_ID}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await vi.waitFor(async () => {
      await flush();
      expect(container.querySelector('button[aria-label="Stop"]')).toBeTruthy();
    }, { timeout: 5000 });

    // No composer Steer/Queue entry pill is rendered; behavior follows Settings
    expect(container.querySelector('.om-sa-followup-pill')).toBeNull();

    const editor = getComposerEditor(container);

    await typeInComposer(editor, 'Redirect current task');
    await flush();

    expect(container.querySelector('button[aria-label="Stop"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="Steer"]')).toBeTruthy();

    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(editor.textContent).toBe('');
    await flush();
    expect(turnBodies).toHaveLength(1);
    expect(turnBodies[0]).toMatchObject({ text: 'Redirect current task', followUpBehavior: 'steer' });

    // Ctrl+Enter sends the opposite behavior (Queue) for a single message and clears composer
    await typeInComposer(editor, 'Queue this after steer', { clear: true });
    await flush();
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(editor.textContent).toBe('');
    await flush();

    expect(queueBodies).toHaveLength(1);
    expect(queueBodies[0].text).toBe('Queue this after steer');
    expect(container.querySelector('.om-sa-queue-panel .om-sa-queue-count')?.textContent).toBe('1');
    expect(container.querySelector('.om-sa-queue-panel')?.textContent).toContain('Queue this after steer');
  } finally {
    setFollowUpBehavior('steer');
    localStorage.removeItem('hf-studio-ui-preferences');
  }
});

it('queues follow-ups with attachments and supports Edit backfill, Send Now, and Delete', async () => {
  clearSuperAgentCache();
  localStorage.removeItem('hf-studio-ui-preferences');
  setFollowUpBehavior('steer');
  const QUEUE_CHAT_ID = '44444444-4444-4444-8444-444444444444';
  const patchCalls: any[] = [];
  let seq = 0;
  let currentChat: SuperAgentChat = {
    id: QUEUE_CHAT_ID,
    title: 'Queue Task',
    intent: 'design',
    engine: 'codex',
    permissionMode: 'on-request',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [{ id: 'u1', role: 'user', text: 'Working on layout', createdAt: 1001 }],
    artifacts: [],
    approvals: [],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [{ id: currentChat.id, title: currentChat.title, intent: currentChat.intent, engine: currentChat.engine, createdAt: 1000, updatedAt: currentChat.updatedAt, state: currentChat.state, artifactCount: 0, messageCount: currentChat.messages.length }] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${QUEUE_CHAT_ID}` && method === 'GET') {
      return json({ conversation: currentChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${QUEUE_CHAT_ID}/queue` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      seq += 1;
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        queuedMessages: [
          ...(currentChat.queuedMessages ?? []),
          {
            id: `q-${seq}`,
            requestId: body.requestId,
            text: body.text,
            ...(body.segments?.length ? { segments: body.segments } : {}),
            ...(body.attachments?.length ? { attachments: body.attachments } : {}),
            ...(body.contextTags?.length ? { contextTags: body.contextTags } : {}),
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      };
      return json({ conversation: currentChat });
    }
    const patchMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/${QUEUE_CHAT_ID}/queue/([^/]+)$`));
    if (patchMatch && method === 'PATCH') {
      const qId = decodeURIComponent(patchMatch[1]);
      const body = JSON.parse(String(init?.body || '{}'));
      patchCalls.push({ qId, body });
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        queuedMessages: (currentChat.queuedMessages ?? []).map(item =>
          item.id === qId
            ? {
                ...item,
                text: body.text,
                ...(body.segments ? { segments: body.segments } : {}),
                attachments: body.attachments,
                updatedAt: Date.now(),
              }
            : item,
        ),
      };
      return json({ conversation: currentChat });
    }
    if (patchMatch && method === 'DELETE') {
      const qId = decodeURIComponent(patchMatch[1]);
      const rest = (currentChat.queuedMessages ?? []).filter(item => item.id !== qId);
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        queuedMessages: rest.length ? rest : undefined,
      };
      return json({ conversation: currentChat });
    }
    const sendMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/${QUEUE_CHAT_ID}/queue/([^/]+)/send$`));
    if (sendMatch && method === 'POST') {
      const qId = decodeURIComponent(sendMatch[1]);
      const target = currentChat.queuedMessages?.find(item => item.id === qId);
      const rest = (currentChat.queuedMessages ?? []).filter(item => item.id !== qId);
      currentChat = {
        ...currentChat,
        updatedAt: currentChat.updatedAt + 1,
        state: 'running',
        queuedMessages: rest.length ? rest : undefined,
        messages: target ? [...currentChat.messages, { id: `u-${qId}`, role: 'user', text: target.text, createdAt: Date.now() }] : currentChat.messages,
      };
      return json({ conversation: currentChat });
    }
    return json({});
  }) as any;

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={QUEUE_CHAT_ID}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await vi.waitFor(async () => {
      await flush();
      expect(container.querySelector('button[aria-label="Stop"]')).toBeTruthy();
    }, { timeout: 5000 });

    // Composer never renders Steer/Queue toggle pill; Agent settings popover only holds approval & settings links
    expect(container.querySelector('.om-sa-followup-pill')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Agent settings"]')!.click());
    await flush();
    const popoverText = document.querySelector('.om-sa-settings-popover')?.textContent ?? '';
    expect(popoverText).not.toContain('Follow-up behavior');
    expect(popoverText).not.toContain('Queue after current run');
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Agent settings"]')!.click());
    await flush();

    // Follow-up behavior is configured via Settings and picked up reactively without a composer pill
    await act(async () => setFollowUpBehavior('queue'));
    await flush();
    expect(container.querySelector('.om-sa-followup-pill')).toBeNull();

    // Attach workspace asset ("Neon Arcade") while agent is running & queue 1st item
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
    await vi.waitFor(async () => {
      await flush();
      expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('Neon Arcade'))).toBe(true);
    }, { timeout: 3000 });
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes('Neon Arcade'))!.click();
    });
    await flush();
    expect(container.querySelector('.om-sa-composer .om-sa-inline-mention')?.textContent).toContain('Neon Arcade');

    const editor = getComposerEditor(container);
    await typeInComposer(editor, 'Inspect attached resource first');
    await flush();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Queue message"]')!.click());
    expect(editor.textContent).toBe('');
    await flush();

    // Queue 2nd item
    await typeInComposer(editor, 'Second follow-up check');
    await flush();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Queue message"]')!.click());
    expect(editor.textContent).toBe('');
    await flush();

    expect(container.querySelector('.om-sa-queue-count')?.textContent).toBe('2');
    const firstRow = container.querySelectorAll('.om-sa-queue-row')[0];
    expect(firstRow.textContent).toContain('Inspect attached resource first');

    // Edit 1st queued item -> backfills structured mention + text into composer -> save updates in place
    await act(async () => firstRow.querySelector<HTMLButtonElement>('button[aria-label="Edit"]')!.click());
    await flush();
    expect(container.querySelector('.om-sa-composer')?.getAttribute('data-editing-queued')).toBe('true');
    expect(container.querySelector('.om-sa-composer-edit-banner')?.textContent).toContain('Editing queued message');
    expect(editor.textContent).toContain('Inspect attached resource first');
    expect(container.querySelector('.om-sa-composer .om-sa-inline-mention')?.textContent).toContain('Neon Arcade');

    await typeInComposer(editor, ' updated');
    await flush();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Save queued message"]')!.click());
    await flush();

    expect(patchCalls).toHaveLength(1);
    expect(patchCalls[0].body.text).toContain('Inspect attached resource first updated');
    expect(patchCalls[0].body.attachments?.length).toBeGreaterThan(0);
    expect(container.querySelector('.om-sa-queue-panel')?.textContent).toContain('Inspect attached resource first updated');

    // Send Now on 1st item -> removes it from queue and starts turn immediately
    await act(async () => container.querySelectorAll('.om-sa-queue-row')[0].querySelector<HTMLButtonElement>('button[aria-label="Send Now"]')!.click());
    await flush();
    expect(container.querySelector('.om-sa-queue-count')?.textContent).toBe('1');
    expect(container.querySelector('.om-sa-queue-panel')?.textContent).not.toContain('Inspect attached resource first updated');
    expect(container.querySelector('.om-sa-queue-panel')?.textContent).toContain('Second follow-up check');

    // Delete remaining queued item -> removes queue panel
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click());
    await flush();
    expect(container.querySelector('.om-sa-queue-panel')).toBeNull();
  } finally {
    setFollowUpBehavior('steer');
    localStorage.removeItem('hf-studio-ui-preferences');
  }
});

it('opens categorized mention menu via + and @ triggers, filters categories, and combines inline text + file + Brand Kit + Skill + Conversation', async () => {
  clearSuperAgentCache();
  const REF_CHAT_ID = '77777777-7777-4777-8777-777777777777';
  const richResources: SuperAgentResourceCatalog = {
    counts: { ...sampleResources.counts, skills: 1, designTemplates: 1 },
    generatedAt: Date.now(),
    items: [
      ...sampleResources.items,
      { id: 'skill-brand-motion', kind: 'skill', title: 'Kinetic Brand Titles', subtitle: 'Broadcast opener skill' },
      { id: 'motion-full-chain', kind: 'workflow', title: 'Idea to Motion Film' },
      { id: 'tpl-saas-hero', kind: 'design-template', title: 'SaaS Hero Kit', subtitle: 'prototype · Marketing', scenario: 'prototype' },
    ],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(richResources);
    }
    if (url.startsWith(`${SUPER_AGENT_API}/files`)) {
      return json({
        items: [
          {
            id: 'custom:skills/demo/agents',
            kind: 'folder',
            title: 'agents',
            subtitle: 'skills/demo',
            filePath: 'skills/demo/agents',
            rootKey: 'custom',
          },
          {
            id: 'custom:AGENTS.md',
            kind: 'file',
            title: 'AGENTS.md',
            subtitle: 'repo',
            filePath: 'AGENTS.md',
            rootKey: 'custom',
            sizeBytes: 4096,
            mimeType: 'text/markdown',
          },
          {
            id: 'custom:docs',
            kind: 'folder',
            title: 'docs',
            subtitle: 'repo/docs',
            filePath: 'docs',
            rootKey: 'custom',
          },
        ],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({
        conversations: [
          {
            id: REF_CHAT_ID,
            title: 'Q4 Design System Spec',
            intent: 'design',
            engine: 'codex',
            state: 'idle',
            artifactCount: 1,
            messageCount: 8,
            createdAt: 1000,
            updatedAt: 5000,
          },
        ],
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const editor = getComposerEditor(container);

  // 1. Typing @ places Add actions first and Commands second (without top category tabs or bottom hint footer); typing @AGENTS ranks exact/stem match #1
  await typeInComposer(editor, 'Compare @');
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeTruthy();
    expect(document.querySelector('.om-sa-mention-cats-bar')).toBeNull();
    expect(document.querySelector('.om-sa-mention-foot')).toBeNull();
    const sectionLabels = [...document.querySelectorAll('.om-sa-mention-section-label')].map(el => el.textContent?.trim());
    expect(sectionLabels[0]).toBe('Add');
    expect(sectionLabels[1]).toBe('Commands');
    const firstRows = [...document.querySelectorAll('.om-sa-mention-row')].slice(0, 5).map(r => r.textContent ?? '');
    expect(firstRows[0]).toContain('Upload files');
    expect(firstRows[1]).toContain('Attach folder');
    expect(firstRows[2]).toContain('Compact');
    expect(firstRows[3]).toContain('Export');
    expect(firstRows[4]).toContain('Feedback');
  }, { timeout: 3000 });

  await typeInComposer(editor, 'AGENTS');
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeTruthy();
    const firstRow = document.querySelector('.om-sa-mention-row');
    expect(firstRow?.textContent).toContain('AGENTS.md');
  }, { timeout: 3000 });

  await act(async () => {
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeNull();
  }, { timeout: 3000 });
  expect(editor.querySelector('.om-sa-inline-mention')?.textContent?.trim()).toBe('AGENTS.md');
  expect(editor.textContent).not.toContain('@AGENTS');

  // 2. Opening via + shows clean search input (no category tabs/footer) -> add Conversation, Brand Kit, and Skill
  const pickViaPlusMenu = async (itemTitle: string) => {
    if (!document.querySelector('.om-sa-mention-menu')) {
      await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
      await flush();
    }
    expect(document.querySelector('.om-sa-mention-cats-bar')).toBeNull();
    expect(document.querySelector('.om-sa-mention-foot')).toBeNull();
    await vi.waitFor(async () => {
      await flush();
      expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes(itemTitle))).toBe(true);
    }, { timeout: 3000 });
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes(itemTitle))!.click();
    });
    await flush();
  };

  await pickViaPlusMenu('Q4 Design System Spec');
  await pickViaPlusMenu('Vercel');
  await pickViaPlusMenu('Kinetic Brand Titles');

  const inlineChips = [...container.querySelectorAll('.om-sa-composer .om-sa-inline-mention')].map(el => el.textContent?.trim());
  expect(inlineChips).toEqual(['AGENTS.md', 'Q4 Design System Spec', 'Vercel', 'Kinetic Brand Titles']);
  // Inline mentions should not duplicate inside the separate tray bar
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();

  // 3. Chinese and English title searches both find the workflow in the English UI.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
  await flush();
  const searchInput = document.querySelector<HTMLInputElement>('.om-sa-mention-search input')!;
  expect(searchInput).toBeTruthy();
  const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  for (const query of ['创意到动效短片', 'Idea to Motion Film']) {
    await act(async () => {
      setInputValue.call(searchInput, query);
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await vi.waitFor(async () => {
      await flush();
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) =>
        String(url).startsWith(`${SUPER_AGENT_API}/resources?`)
        && new URL(String(url), location.href).searchParams.get('query') === query,
      )).toBe(true);
      expect(document.querySelector('.om-sa-mention-list')?.textContent).toContain('Idea to Motion Film');
    }, { timeout: 3000 });
  }
  // Escape closes the menu while searching.
  await act(async () => {
    searchInput.focus();
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeNull();
  }, { timeout: 3000 });

  // 3b. Typing /feed opens slash Commands menu and Enter launches the Feedback dialog cleanly
  await typeInComposer(editor, ' /feed');
  await vi.waitFor(async () => {
    await flush();
    const menu = document.querySelector('.om-sa-mention-menu');
    expect(menu?.getAttribute('data-source')).toBe('slash');
    const firstRow = document.querySelector('.om-sa-mention-row');
    expect(firstRow?.textContent).toContain('Feedback');
  }, { timeout: 3000 });

  await act(async () => {
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-feedback-dialog')).toBeTruthy();
  }, { timeout: 3000 });
  expect(editor.textContent).not.toContain('/feed');
  await act(async () => {
    document.querySelector<HTMLButtonElement>('.om-sa-feedback-cancel-btn')!.click();
  });
  await flush();

  // 4. Toggling active={false} dismisses an open mention menu cleanly
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
  await flush();
  expect(document.querySelector('.om-sa-mention-menu')).toBeTruthy();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active={false}
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeNull();
  }, { timeout: 3000 });
});

it('renders scenario icons instead of broken HTML preview images and falls back on broken image error in mention menu', async () => {
  clearSuperAgentCache();
  const catalogWithHtmlAndBrokenImg: SuperAgentResourceCatalog = {
    counts: { ...sampleResources.counts, designTemplates: 1, motionTemplates: 1, designProjects: 1 },
    generatedAt: Date.now(),
    items: [
      {
        id: 'velar',
        kind: 'design-template',
        title: 'Velar Luxury Real Estate',
        subtitle: 'Prototype · design',
        scenario: 'prototype',
        previewUrl: '/motion-api/design/catalog/templates/velar/preview/index.html',
      },
      {
        id: 'kinetic-reel',
        kind: 'motion-template',
        title: 'Kinetic Reel',
        subtitle: '16:9 · Motion',
        previewUrl: '/motion-api/templates/kinetic-reel/poster.png',
      },
      {
        id: 'proj-resume',
        kind: 'design-project',
        title: 'Interactive Resume',
        subtitle: 'Prototype',
        scenario: 'prototype',
        previewUrl: '/motion-api/design/raw/proj-resume/index.html',
      },
    ],
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(catalogWithHtmlAndBrokenImg);
    }
    if (url.startsWith(`${SUPER_AGENT_API}/files`)) {
      return json({ items: [] });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/chats`)) {
      return json({ conversations: [] });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-mention-menu')).toBeTruthy();
    expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('Velar Luxury Real Estate'))).toBe(true);
  }, { timeout: 3000 });

  const findRow = (title: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes(title));

  const designTplRow = findRow('Velar Luxury Real Estate')!;
  expect(designTplRow).toBeTruthy();
  expect(designTplRow.querySelectorAll('img')).toHaveLength(0);
  expect(designTplRow.querySelector('.om-sa-mention-row-thumb svg')).toBeTruthy();

  const designProjRow = findRow('Interactive Resume')!;
  expect(designProjRow).toBeTruthy();
  expect(designProjRow.querySelectorAll('img')).toHaveLength(0);
  expect(designProjRow.querySelector('.om-sa-mention-row-thumb svg')).toBeTruthy();

  const motionTplRow = findRow('Kinetic Reel')!;
  expect(motionTplRow).toBeTruthy();
  const motionImg = motionTplRow.querySelector<HTMLImageElement>('.om-sa-mention-row-thumb img')!;
  expect(motionImg).toBeTruthy();
  expect(motionImg.getAttribute('src')).toBe('/motion-api/templates/kinetic-reel/poster.png');

  await act(async () => {
    motionImg.dispatchEvent(new Event('error'));
  });
  await flush();

  expect(motionTplRow.querySelectorAll('img')).toHaveLength(0);
  expect(motionTplRow.querySelector('.om-sa-mention-row-thumb svg')).toBeTruthy();
});

it('uploads arbitrary non-media files via file input, drag-and-drop, and clipboard paste into inline composer mentions', async () => {
  clearSuperAgentCache();
  const uploadCalls: { name: string; contentType: string }[] = [];
  let seq = 0;

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url === `${SUPER_AGENT_API}/chats`) {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/uploads` && init?.method === 'POST') {
      seq += 1;
      const headers = new Headers(init.headers);
      const decodedName = decodeURIComponent(headers.get('X-File-Name') || `file-${seq}.txt`);
      uploadCalls.push({ name: decodedName, contentType: headers.get('Content-Type') || '' });
      return json({
        attachment: {
          id: `up-${seq}`,
          kind: 'file',
          title: decodedName,
          subtitle: 'Uploaded file',
          rootKey: 'upload',
          filePath: decodedName,
          sizeBytes: 128,
          mimeType: headers.get('Content-Type') || 'text/plain',
          previewUrl: `${SUPER_AGENT_API}/uploads/up-${seq}`,
        },
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  // 1. File input upload (.md)
  const fileInputs = [...container.querySelectorAll<HTMLInputElement>('input[type="file"]')];
  expect(fileInputs.length).toBeGreaterThanOrEqual(2);
  const mdFile = new File(['# Notes\nhello'], 'spec.md', { type: 'text/markdown' });
  await act(async () => {
    Object.defineProperty(fileInputs[0], 'files', { value: [mdFile], configurable: true });
    fileInputs[0].dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  });

  // 2. Drag & drop (.json) onto conversation stream
  const jsonFile = new File(['{"tokens":true}'], 'tokens.json', { type: 'application/json' });
  const streamEl = container.querySelector<HTMLElement>('.om-sa-stream')!;
  await act(async () => {
    const dropEv = new Event('drop', { bubbles: true, cancelable: true }) as unknown as DragEvent;
    Object.defineProperty(dropEv, 'dataTransfer', { value: { files: [jsonFile], types: ['Files'] } });
    streamEl.dispatchEvent(dropEv);
    await flush();
  });

  // 3. Clipboard paste (.csv) into Lexical editor
  const csvFile = new File(['col1,col2\na,b'], 'metrics.csv', { type: 'text/csv' });
  const editor = getComposerEditor(container);
  await act(async () => {
    editor.focus();
    const pasteEv = new Event('paste', { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
    Object.defineProperty(pasteEv, 'clipboardData', {
      value: {
        getData: () => '',
        files: [csvFile],
        items: [{ kind: 'file', getAsFile: () => csvFile }],
      },
    });
    editor.dispatchEvent(pasteEv);
    await flush();
  });

  expect(uploadCalls.map(u => u.name)).toEqual(['spec.md', 'tokens.json', 'metrics.csv']);
  const inlineTitles = [...container.querySelectorAll('.om-sa-composer .om-sa-inline-mention')].map(el => el.textContent?.trim());
  expect(inlineTitles).toEqual(['spec.md', 'tokens.json', 'metrics.csv']);
});

it('renders clickable inline mention chips in UserMessageBubble, previews workspace files in draft mode without creating a chat, and switches referenced conversations', async () => {
  clearSuperAgentCache();
  const REF_CHAT_ID = '88888888-8888-4888-8888-888888888888';
  const CREATED_CHAT_ID = '99999999-9999-4999-8999-999999999999';
  const createChatCalls: any[] = [];
  const turnBodies: any[] = [];
  const onChatIdChange = vi.fn();
  let createdChat: SuperAgentChat | null = null;

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url.startsWith(`${SUPER_AGENT_API}/files`)) {
      return json({
        items: [
          {
            id: 'custom:README.md',
            kind: 'file',
            title: 'README.md',
            subtitle: 'repo',
            filePath: 'README.md',
            rootKey: 'custom',
            sizeBytes: 1024,
            mimeType: 'text/markdown',
          },
        ],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/file-content`)) {
      return json({
        path: 'README.md',
        content: '# OpenMotion\nSuper Agent workspace documentation.\n',
        binary: false,
        sizeBytes: 49,
        mimeType: 'text/markdown',
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({
        conversations: [
          {
            id: REF_CHAT_ID,
            title: 'Prior Research Thread',
            intent: 'chat',
            engine: 'codex',
            state: 'idle',
            artifactCount: 0,
            messageCount: 4,
            createdAt: 1000,
            updatedAt: 5000,
          },
        ],
      });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      createChatCalls.push(JSON.parse(String(init?.body || '{}')));
      createdChat = {
        id: CREATED_CHAT_ID,
        title: 'New conversation',
        engine: 'codex',
        permissionMode: 'on-request',
        createdAt: 6000,
        updatedAt: 6000,
        state: 'idle',
        messages: [],
        artifacts: [],
        approvals: [],
      };
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CREATED_CHAT_ID}/turn` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      createdChat = {
        ...createdChat!,
        state: 'running',
        updatedAt: 6001,
        messages: [
          {
            id: 'u-mention-1',
            role: 'user',
            text: body.text,
            segments: body.segments,
            attachments: body.attachments,
            createdAt: 6001,
          },
        ],
      };
      return json({ conversation: createdChat });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={onChatIdChange}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  // Attach README.md and Prior Research Thread inline
  await typeInComposer(getComposerEditor(container), 'Summarize @README');
  await vi.waitFor(async () => {
    await flush();
    expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('README.md'))).toBe(true);
  }, { timeout: 3000 });
  await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes('README.md'))!.click();
  });
  await flush();

  // Clicking the draft inline README.md chip previews it in ArtifactBrowserPane WITHOUT creating a server chat
  const draftFileChip = container.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-inline-mention[data-kind="file"]')!;
  expect(draftFileChip).toBeTruthy();
  await act(async () => draftFileChip.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-workspace-file-view .om-sa-markdown-doc')?.textContent).toContain('OpenMotion');
  }, { timeout: 3000 });
  expect(createChatCalls).toHaveLength(0);

  // Also add referenced conversation chip inline, then submit
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Attach workspace resources"]')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect([...document.querySelectorAll('.om-sa-mention-row')].some(r => r.textContent?.includes('Prior Research Thread'))).toBe(true);
  }, { timeout: 3000 });
  await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')].find(r => r.textContent?.includes('Prior Research Thread'))!.click();
  });
  await flush();

  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await flush();

  expect(turnBodies).toHaveLength(1);
  expect(turnBodies[0].segments?.some((s: any) => s.type === 'mention' && s.kind === 'file')).toBe(true);
  expect(turnBodies[0].segments?.some((s: any) => s.type === 'mention' && s.kind === 'chat')).toBe(true);

  // UserMessageBubble renders both clickable inline chips and avoids duplicating them above the bubble
  const sentInlineChips = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-user-bubble .om-sa-inline-mention')];
  expect(sentInlineChips.map(el => el.textContent?.trim())).toEqual(['README.md', 'Prior Research Thread']);
  expect(container.querySelector('.om-sa-message[data-role="user"] .om-sa-msg-attachments')).toBeNull();

  // Clicking the referenced conversation chip switches to that chat
  await act(async () => sentInlineChips[1].click());
  expect(onChatIdChange).toHaveBeenCalledWith(REF_CHAT_ID);
});

it('auto-attaches sample reference images for edit cards, syncs scene/audioType, and sends clean asset directives', async () => {
  const sentTurns: any[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.startsWith('/motion-api/settings/agents')) {
      return json({
        agents: [
          {
            id: 'antigravity',
            label: 'Antigravity',
            icon: 'antigravity',
            installed: true,
            auth: 'signed-in',
            models: [{ id: 'default', label: 'Default' }],
          },
        ],
      });
    }
    if (url.startsWith('/motion-api/models/gateway')) {
      return json({
        status: {
          providers: [
            {
              id: 'account',
              label: 'OpenDesign',
              enabled: true,
              configured: true,
              available: true,
              credentialSource: 'account',
              verification: 'unverified',
              mediaEntitlement: 'included',
            },
          ],
          routes: {
            image: 'account:gpt-image-2.6-flare',
            audio: 'account:elevenlabs-music-v2',
          },
          capabilities: [],
        },
        models: [
          {
            id: 'account:gpt-image-2.6-flare',
            provider: 'account',
            modelId: 'gpt-image-2.6-flare',
            label: 'gpt-image-2.6-flare',
            modality: 'image',
            mode: 'text-to-image',
            source: 'live',
            supportsImageReference: true,
            maxInputImages: 1,
          },
          {
            id: 'account:elevenlabs-music-v2',
            provider: 'account',
            modelId: 'elevenlabs-music-v2',
            label: 'ElevenLabs Music',
            modality: 'audio',
            mode: 'text-to-audio',
            source: 'builtin',
          },
          {
            id: 'account:elevenlabs-v3',
            provider: 'account',
            modelId: 'elevenlabs-v3',
            label: 'ElevenLabs Voice',
            modality: 'audio',
            mode: 'text-to-speech',
            source: 'builtin',
          },
        ],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      return json({
        conversation: {
          ...sampleChat,
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          messages: [],
          artifacts: [],
          approvals: [],
          state: 'idle',
        },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb` && (!init?.method || init.method === 'GET')) {
      return json({
        conversation: {
          ...sampleChat,
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          messages: [],
          artifacts: [],
          approvals: [],
          state: 'idle',
        },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats`) return json({ conversations: [] });
    if (url.includes('/motion-api/assets/upload')) {
      return json({
        asset: {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'speaker-studio.webp',
          modality: 'image',
          currentVersionId: '22222222-2222-4222-8222-222222222222',
          versions: [{ id: '22222222-2222-4222-8222-222222222222', mimeType: 'image/webp' }],
        },
      });
    }
    if (url.endsWith('.webp') || url.endsWith('.jpg') || url.startsWith('data:')) {
      return new Response(new Uint8Array([82, 73, 70, 70]), { status: 200, headers: { 'Content-Type': 'image/webp' } });
    }
    if (url.endsWith('/turn') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      sentTurns.push(body);
      return json({
        conversation: {
          ...sampleChat,
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          state: 'running',
          messages: [{ id: 'u1', role: 'user', text: body.text, createdAt: Date.now() }],
        },
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  // Open Design Studio -> defaults to Image design -> click "From studio to living room" edit card
  await act(async () => {
    [...container.querySelectorAll<HTMLButtonElement>('.om-sa-starter-card')].find(b => b.textContent?.includes('Design Studio'))!.click();
  });
  await flush();

  const editCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')].find(
    b => b.textContent?.includes('From studio to living room'),
  )!;
  expect(editCard).toBeTruthy();
  await act(async () => editCard.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-composer-chips')?.textContent).toContain('speaker-studio.webp');
  }, { timeout: 3000 });

  // Switch to Text to image tab and click a text-to-image card -> clears auto-attached sample
  const t2iTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')].find(
    b => b.textContent?.includes('Text to image'),
  )!;
  expect(t2iTab).toBeTruthy();
  await act(async () => t2iTab.click());
  await flush();

  const t2iCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')].find(
    b => b.textContent?.includes('Product portrait'),
  )!;
  expect(t2iCard).toBeTruthy();
  await act(async () => t2iCard.click());
  await flush();
  expect(container.querySelector('.om-sa-composer-chips')).toBeNull();

  // Switch back to All image scenes, click the edit card again, and submit
  const allImageTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')].find(
    b => b.textContent?.includes('All image scenes'),
  )!;
  await act(async () => allImageTab.click());
  await flush();
  const editCardAgain = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-card')].find(
    b => b.textContent?.includes('From studio to living room'),
  )!;
  await act(async () => editCardAgain.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-composer-chips')?.textContent).toContain('speaker-studio.webp');
  }, { timeout: 3000 });

  const editor = getComposerEditor(container);
  expect(editor.textContent).toContain('Keep the speaker in place');

  // Verify immediate optimistic clear even while /turn request is still in-flight, and failure rollback
  let failFirstTurn = true;
  let releasePendingTurn!: () => void;
  const origFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/turn') && init?.method === 'POST') {
      if (failFirstTurn) {
        failFirstTurn = false;
        return new Response(JSON.stringify({ error: 'Transient network error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      await new Promise<void>(resolve => { releasePendingTurn = resolve; });
    }
    return origFetch(input, init);
  }) as any;

  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  // Failed turn restores draft text & sample attachment cleanly
  await flush();
  expect(editor.textContent).toContain('Keep the speaker in place');
  expect(container.querySelector('.om-sa-composer-chips')?.textContent).toContain('speaker-studio.webp');

  // Now submit while /turn fetch stays in-flight: composer must clear immediately before response resolves
  let sendClickDone = false;
  let sendClickPromise!: Promise<void>;
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click();
    sendClickPromise = Promise.resolve().then(() => { sendClickDone = true; });
    await sendClickPromise;
  });
  expect(sendClickDone).toBe(true);
  await vi.waitFor(() => {
    expect(editor.textContent).toBe('');
    expect(container.querySelector('.om-sa-composer-chips')).toBeNull();
  }, { timeout: 2000 });
  expect(container.querySelector('.om-sa-followup-pill')).toBeNull();

  await act(async () => {
    releasePendingTurn();
    await flush();
  });

  expect(sentTurns).toHaveLength(1);
  expect(sentTurns[0].attachments.some((a: any) => a.id === '11111111-1111-4111-8111-111111111111')).toBe(true);
  expect(sentTurns[0].hiddenInstructions).toContain('scene="image-edit"');
  expect(sentTurns[0].hiddenInstructions).toContain('"assetId":"11111111-1111-4111-8111-111111111111"');
  expect(sentTurns[0].hiddenInstructions).toContain('opendesign_present(target="artifact", assetId=..., versionId=...)');
  expect(editor.textContent).toBe('');
  expect(container.querySelector('.om-sa-followup-pill')).toBeNull();
});

it('clamps out-of-range bounded numeric SSOT parameters on blur and emits clamped wire value', async () => {
  const { turnBodies } = await setupMultimodalSsotMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          requestedMode="media"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  const topBar = container.querySelector('.om-sa-composer-top-bar')!;
  const videoModelTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('Seedance 2.0')) as HTMLButtonElement;
  await act(async () => videoModelTrigger.click());
  await flush();
  const wanRow = [...document.querySelectorAll('.om-sa-mode-model-row')].find(el => el.textContent?.includes('Wan 2.2')) as HTMLButtonElement;
  await act(async () => wanRow.click());
  await flushMore();

  const paramTrigger = [...topBar.querySelectorAll('button')].find(b => b.textContent?.includes('720p')) as HTMLButtonElement;
  await act(async () => paramTrigger.click());
  await flush();

  const advSummary = document.querySelector('details.om-sa-adv-params summary')!;
  await act(async () => advSummary.click());
  await flush();

  const framesInput = document.querySelector('input[type="number"][aria-label="Frames"]') as HTMLInputElement;
  expect(framesInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(framesInput, '999');
    framesInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
  await act(async () => {
    framesInput.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    framesInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await flush();
  expect(framesInput.value).toBe('161');

  await typeInComposer(getComposerEditor(container), 'Clamped Wan 2.2 render');
  await flush();
  await act(async () => (container.querySelector('button[aria-label="Send"]') as HTMLButtonElement).click());
  await flushMore();

  expect(turnBodies[0]?.hiddenInstructions).toContain('model="fal:fal-ai/wan/v2.2-a14b/text-to-video"');
  expect(turnBodies[0]?.hiddenInstructions).toContain('"num_frames":161');
});

it('keeps Motion graphics inside video creation and separates its templates from AI Video', async () => {
  setupDesignStudioMocks({ extraVideoAssets: 24, assetPageFailures: 1 });
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  // 1) Create audio is tucked inside Explore more
  const moreBtn = [...container.querySelectorAll('.om-sa-starter-card')].find(
    el => el.textContent?.includes('Explore more'),
  ) as HTMLButtonElement;
  await act(async () => moreBtn.click());
  await flush();
  expect(document.querySelector('.om-sa-more-menu')?.textContent).toContain('Create audio');
  await act(async () => moreBtn.click());
  await flush();

  // Motion graphics remains available through the engine picker in video mode.
  expect(container.querySelector('.om-sa-starter-grid')?.textContent).not.toContain('Motion graphics');
  await act(async () => ([...container.querySelectorAll<HTMLButtonElement>('.om-sa-starter-card')]
    .find(el => el.textContent?.includes('Make a video'))!).click());
  await flushMore();
  await act(async () => ([...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-bar button')]
    .find(el => el.textContent?.includes('AI Video'))!).click());
  await flush();
  await act(async () => ([...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')]
    .find(el => el.textContent?.includes('Motion graphics'))!).click());
  await flushMore();

  expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Motion graphics');
  expect(container.textContent).toContain('Direct an editable Motion film');
  const motionTabsText = container.querySelector('.om-sa-showcase-tabs')?.textContent ?? '';
  expect(motionTabsText).toContain('TOP 100 brands');
  expect(motionTabsText).not.toContain('AI Video & Seedance');
  expect(motionTabsText).not.toContain('All video');

  // 3) Switching Engine pill to AI Video swaps showcase to pure AI Video templates
  const engineTrigger = [...container.querySelectorAll('.om-sa-composer-top-bar button')].find(
    b => b.textContent?.includes('Motion graphics'),
  ) as HTMLButtonElement;
  await act(async () => engineTrigger.click());
  await flush();
  const aiVideoChoice = [...document.querySelectorAll('.om-sa-popover-pill')].find(
    b => b.textContent?.includes('AI Video'),
  ) as HTMLButtonElement;
  expect(aiVideoChoice).toBeTruthy();
  await act(async () => aiVideoChoice.click());
  await flushMore();

  expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('AI Video');
  expect(container.textContent).toContain('Direct cinema shots');
  const videoTabsText = container.querySelector('.om-sa-showcase-tabs')?.textContent ?? '';
  expect(videoTabsText).toContain('All video');
  expect(videoTabsText).toContain('Cinema Studio');
  expect(videoTabsText).toContain('Seedance 2.5');
  expect(videoTabsText).not.toContain('TOP 100 brands');
  expect(videoTabsText).not.toContain('Motion graphics');

  // 4) Motion Studio hides the standalone hero close button; clearing the active mode returns home
  expect(container.querySelector('.om-sa-mode-hero-close')).toBeNull();
  const clearModeBtn = container.querySelector('button[aria-label="Clear mode"]') as HTMLButtonElement;
  await act(async () => clearModeBtn.click());
  await flush();
  const videoStarter = [...container.querySelectorAll('.om-sa-starter-card')].find(
    el => el.textContent?.includes('Make a video'),
  ) as HTMLButtonElement;
  expect(videoStarter).toBeTruthy();
  await act(async () => videoStarter.click());
  await flushMore();

  expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('AI Video');
  expect(container.querySelector('.om-sa-showcase-tabs')?.textContent).toContain('All video');
  expect(container.querySelector('.om-sa-showcase-tabs')?.textContent).not.toContain('TOP 100 brands');

  const assetTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')].find(
    tab => tab.textContent?.startsWith('Workspace Assets'),
  )!;
  await act(async () => assetTab.click());
  expect(assetTab.querySelector('.om-sa-tab-count')?.textContent).toBe('25');
  const videoCard = container.querySelector('.om-sa-showcase-grid .om-sa-showcase-card')!;
  expect(videoCard.textContent).toContain('Product Video');
  expect(videoCard.querySelector('[data-modality="video"] [data-thumbnail-loading]')).toBeTruthy();
  expect(videoCard.querySelector('video')).toBeNull();
  const loadMore = container.querySelector<HTMLButtonElement>('.om-sa-showcase-load-more button')!;
  expect(loadMore.textContent).toContain('Load more');
  await act(async () => loadMore.click());
  await flushMore();
  expect(loadMore.textContent).toContain('Retry');
  expect(videoCard.textContent).toContain('Product Video');
  await act(async () => loadMore.click());
  await flushMore();
  expect(container.querySelector('.om-sa-showcase-grid')?.textContent).toContain('Extra Video 24');
  expect(container.querySelector('.om-sa-showcase-load-more')).toBeNull();
});

it('embeds Motion Studio Editor in Super Agent without remounting on revision updates and supports selection attach + open-file', async () => {
  const MOTION_CHAT_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  let currentMotionChat: SuperAgentChat = {
    id: MOTION_CHAT_ID,
    title: 'Motion Reel Edit',
    engine: 'codex',
    model: 'gpt-5',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [
      {
        id: 'mm1',
        role: 'user',
        text: 'Create an intro reel',
        createdAt: 1001,
      },
      {
        id: 'mm2',
        role: 'tool',
        text: 'openmotion_create_project: IntroReel',
        createdAt: 1002,
        toolEvent: {
          callId: 'mc1',
          tool: 'openmotion_create_project',
          label: 'Created Motion project',
          status: 'completed',
          summary: 'IntroReel',
          artifactId: 'motion:mproj-1',
          startedAt: 1002,
          finishedAt: 1003,
          fileOperations: [{ kind: 'modify', path: 'scenes/intro.html', artifactId: 'motion:mproj-1' }],
        },
      },
      {
        id: 'mm3',
        role: 'assistant',
        text: 'Created your **IntroReel** project.',
        createdAt: 1004,
      },
    ],
    artifacts: [
      {
        id: 'motion:mproj-1',
        kind: 'motion-project',
        title: 'IntroReel',
        subtitle: 'motion',
        projectId: 'mproj-1',
        revision: 'mrev-1',
        createdAt: 1003,
        updatedAt: 1003,
        presentedAt: 1003,
      },
    ],
    activeArtifactId: 'motion:mproj-1',
    approvals: [],
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url === `${SUPER_AGENT_API}/chats/${MOTION_CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: currentMotionChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${MOTION_CHAT_ID}` && init?.method === 'PATCH') {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      currentMotionChat = { ...currentMotionChat, ...body };
      return json({ conversation: currentMotionChat });
    }
    return baseFetch(input, init);
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={MOTION_CHAT_ID}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  // Open viewer via deliverable card primary action ("Open editor")
  const openEditorBtn = [...container.querySelectorAll('.om-sa-deliverable-btn[data-primary]')].find(
    b => b.textContent?.includes('Open editor'),
  ) as HTMLButtonElement;
  expect(openEditorBtn).toBeTruthy();
  await act(async () => openEditorBtn.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-viewer iframe')).toBeTruthy();
  }, { timeout: 5000 });

  const iframe = document.querySelector('.om-sa-viewer iframe') as HTMLIFrameElement;
  const src = iframe.getAttribute('src') ?? '';
  expect(src).toContain('project=mproj-1');
  expect(src).toContain('superAgent=1');
  expect(src).toContain('saBridge=');
  expect(src).not.toContain('projectList=collapsed');
  const bridgeToken = new URLSearchParams(src.split('?')[1].split('#')[0]).get('saBridge')!;
  expect(bridgeToken).toBeTruthy();

  const postedToIframe: unknown[] = [];
  Object.defineProperty(iframe, 'contentWindow', {
    configurable: true,
    value: {
      postMessage: (data: unknown) => {
        postedToIframe.push(data);
      },
    },
  });

  // Notify parent that iframe bridge is ready
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      data: { type: 'om:sa-motion-ready', token: bridgeToken, projectId: 'mproj-1' },
    }));
  });
  await flush();

  const emitMotionChat = async (next: SuperAgentChat) => {
    currentMotionChat = next;
    const listeners = MockEventSource.instances.at(-1)?.listeners.get('chat') ?? [];
    expect(listeners.length).toBeGreaterThan(0);
    await act(async () => {
      for (const listener of listeners) {
        listener(new MessageEvent('chat', { data: JSON.stringify(next) }));
      }
    });
    await flush();
  };

  await emitMotionChat({
    ...currentMotionChat,
    artifacts: [{ ...currentMotionChat.artifacts[0], revision: 'mrev-2', updatedAt: 3000 }],
    updatedAt: 3000,
  });
  expect(document.querySelector('.om-sa-viewer iframe')).toBe(iframe);

  // Incoming om:sa-motion-selection updates the toolbar attach chip label
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      data: {
        type: 'om:sa-motion-selection',
        token: bridgeToken,
        snapshot: {
          projectId: 'mproj-1',
          activeCompPath: 'scenes/intro.html',
          editingFile: 'scenes/intro.html',
          currentTime: 1.5,
          duration: 8,
          fps: 30,
          inPoint: null,
          outPoint: null,
          rangeSelection: null,
          domSelection: { label: 'Title Card', tagName: 'h1', selector: '#title-card', sourceFile: 'scenes/intro.html' },
          groupSelections: [],
          timelineClips: [{ id: 'clip-1', label: 'Title Card', start: 0, duration: 3 }],
          keyframeCount: 1,
          consoleErrors: [],
        },
      },
    }));
  });
  await flush();

  const motionAttachBtn = document.querySelector('.om-sa-motion-attach-btn') as HTMLButtonElement;
  expect(motionAttachBtn).toBeTruthy();
  expect(motionAttachBtn.getAttribute('data-has-selection')).toBe('true');
  expect(motionAttachBtn.textContent).toContain('Title Card · 1.5s');

  // Clicking toolbar attach button sends attach-selection command into iframe
  await act(async () => motionAttachBtn.click());
  expect(postedToIframe.some((m: any) => m?.command === 'attach-selection')).toBe(true);

  // Receiving om:sa-motion-attach adds the selection chip into the composer
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      data: {
        type: 'om:sa-motion-attach',
        token: bridgeToken,
        kind: 'selection',
        sendImmediately: false,
        snapshot: {
          projectId: 'mproj-1',
          activeCompPath: 'scenes/intro.html',
          editingFile: 'scenes/intro.html',
          currentTime: 1.5,
          duration: 8,
          fps: 30,
          inPoint: null,
          outPoint: null,
          rangeSelection: null,
          domSelection: { label: 'Title Card', tagName: 'h1', selector: '#title-card', sourceFile: 'scenes/intro.html' },
          groupSelections: [],
          timelineClips: [{ id: 'clip-1', label: 'Title Card', start: 0, duration: 3 }],
          keyframeCount: 1,
          consoleErrors: [],
        },
      },
    }));
  });
  await flush();
  expect(container.querySelector('.om-sa-composer')?.textContent).toContain('Title Card · 1.5s');

  // Opening changed file for Motion project posts open-file command into iframe
  const changedFilePill = [...container.querySelectorAll('button')].find(
    b => b.textContent?.includes('scenes/intro.html'),
  ) as HTMLButtonElement | undefined;
  if (changedFilePill) {
    await act(async () => changedFilePill.click());
    await flush();
    expect(postedToIframe.some((m: any) => m?.command === 'open-file' && m?.filePath === 'scenes/intro.html')).toBe(true);
  }

  const closeViewer = container.querySelector<HTMLButtonElement>('.om-sa-viewer button[aria-label="Close viewer"]')!;
  await act(async () => closeViewer.click());
  expect(container.querySelector('.om-sa-viewer iframe')).toBeNull();

  await emitMotionChat({
    ...currentMotionChat,
    artifacts: [{ ...currentMotionChat.artifacts[0], presentedAt: 4000, updatedAt: 4000 }],
    updatedAt: 4000,
  });
  const automaticallyOpened = container.querySelector<HTMLIFrameElement>('.om-sa-viewer iframe')!;
  expect(automaticallyOpened.src).toContain('projectList=collapsed');

  await emitMotionChat({
    ...currentMotionChat,
    artifacts: [{ ...currentMotionChat.artifacts[0], presentedAt: 5000, updatedAt: 5000 }],
    updatedAt: 5000,
  });
  expect(container.querySelector('.om-sa-viewer iframe')).toBe(automaticallyOpened);
  expect(automaticallyOpened.src).toContain('projectList=collapsed');
});

it('enters Slide deck from primary Create slides card and Document from Explore more', async () => {
  setupDesignStudioMocks();
  const flushMore = async () => {
    await flush();
    await flush();
  };

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  // 1) Primary Create slides -> Design Studio Slide deck module
  const slidesCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-starter-card')].find(
    el => el.textContent?.includes('Create slides'),
  )!;
  expect(slidesCard).toBeTruthy();
  await act(async () => slidesCard.click());
  await flushMore();

  expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Slide deck');
  expect(container.querySelector('.om-sa-showcase-tabs [data-active="true"]')?.textContent).toContain('Slide deck');
  expect(container.textContent).toContain('Series A Pitch Deck');

  // Return to creation home (new homeVisit) since dedicated Design Studio omits the composer Clear mode pill.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          homeVisit={2}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flushMore();

  // 2) Explore more -> Document -> Design Studio Document module + A4 Portrait pill + scaffold
  const moreBtn = container.querySelector<HTMLButtonElement>('.om-sa-starter-card-more')!;
  await act(async () => moreBtn.click());
  await flushMore();

  const docItem = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-more-menu .om-sa-more-item')].find(
    el => el.textContent?.includes('Document'),
  )!;
  expect(docItem).toBeTruthy();
  await act(async () => docItem.click());
  await flushMore();

  expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Document');
  expect(container.querySelector('.om-sa-composer')?.textContent).toContain('A4 Portrait');
  expect(container.querySelector('.om-sa-showcase-tabs [data-active="true"]')?.textContent).toContain('Document');
  expect(container.textContent).toContain('Executive Finance Report');
});

it('opens Research a topic with deliverable quick-switch, floating pills, skill pinning, and Design Studio auto-scaffolding', async () => {
  clearSuperAgentCache();
  const { createdChats, turnBodies } = setupDesignStudioMocks();
  const baseFetch = globalThis.fetch as any;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${SUPER_AGENT_API}/resources`) && url.includes('kind=design-skill')) {
      return new Response(
        JSON.stringify({
          counts: {},
          items: [
            { id: 'frontend-dev', kind: 'design-skill', title: 'Frontend Dev Skill', subtitle: 'prototype', scenario: 'prototype' },
            { id: 'research-decision-room', kind: 'design-skill', title: 'Research Decision Room', subtitle: 'document', scenario: 'document' },
          ],
          generatedAt: Date.now(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return baseFetch(input, init);
  }) as any;

  const createProjectSpy = vi.spyOn(designClient, 'createProject').mockResolvedValue({
    project: {
      id: 'dproj-research-1',
      title: 'Sync engine decision room',
      scenario: 'prototype',
      entry: 'index.html',
      revision: 'rev-r1',
      createdAt: 1,
      updatedAt: 1,
    },
  } as any);

  const flushMore = async () => {
    await flush();
    await flush();
  };

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flushMore();

    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-starter-card-more')!.click());
    await flushMore();
    const researchItem = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-more-menu .om-sa-more-item')].find(
      el => el.textContent?.includes('Research a topic'),
    )!;
    await act(async () => researchItem.click());
    await flushMore();

    // Quick-switch deliverable cards & floating pills
    const stripLabels = [...container.querySelectorAll('.om-sa-design-module-card')].map(el => el.textContent?.trim());
    expect(stripLabels).toEqual(['Visual Report', 'Decision Room', 'Research Deck', 'Briefing Memo']);
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Visual Report');
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Balanced');
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Charts & citations');

    // Open Research depth pill and select Deep dive
    const depthBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
      el => el.textContent?.includes('Balanced'),
    )!;
    await act(async () => depthBtn.click());
    await flushMore();
    const deepChoice = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-game-choice-row')].find(
      el => el.textContent?.includes('Deep dive'),
    )!;
    expect(deepChoice).toBeTruthy();
    await act(async () => deepChoice.click());
    await flushMore();
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Deep dive');

    // Switch deliverable quick-switch card to Decision Room -> filters to Decision Boards
    const decisionCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-module-card')].find(
      el => el.textContent?.includes('Decision Room'),
    )!;
    await act(async () => decisionCard.click());
    await flushMore();
    expect(container.querySelector('.om-sa-showcase-tabs [data-active="true"]')?.textContent).toContain('Decision Boards');
    expect(container.textContent).toContain('Live Sales Telemetry');

    // Design Skills tab pins research-decision-room first
    const skillsTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')].find(
      el => el.textContent?.includes('Design Skills'),
    )!;
    await act(async () => skillsTab.click());
    await flushMore();
    const firstSkill = container.querySelector('.om-sa-showcase-grid')?.textContent ?? '';
    expect(firstSkill.indexOf('Research Decision Room')).toBeGreaterThan(-1);
    expect(firstSkill.indexOf('Research Decision Room')).toBeLessThan(firstSkill.indexOf('Frontend Dev Skill'));

    // Submit blank prompt -> delegates Design project creation to the Agent instead of eagerly pre-scaffolding
    await typeInComposer(getComposerEditor(container), 'Compare SQLite sync vs Postgres');
    await flushMore();
    const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"], .om-sa-send-btn')!;
    await act(async () => sendBtn.click());
    await flushMore();

    expect(createProjectSpy).not.toHaveBeenCalled();
    expect(createdChats[0]?.body?.intent).toBe('research');
    expect(turnBodies[0]?.mode).toBe('research');
    expect(turnBodies[0]?.hiddenInstructions).toContain('Decision Room');
    expect(turnBodies[0]?.hiddenInstructions).toContain('scenario="prototype"');
  } finally {
    createProjectSpy.mockRestore();
  }
});

it('opens Visualization with type quick-switch, Engine & Data pills, skill pinning, and delegates blank WebGL creation to the Agent', async () => {
  clearSuperAgentCache();
  const { createdChats, turnBodies } = setupDesignStudioMocks();
  const baseFetch = globalThis.fetch as any;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${SUPER_AGENT_API}/resources`) && url.includes('kind=design-skill')) {
      return new Response(
        JSON.stringify({
          counts: {},
          items: [
            { id: 'frontend-dev', kind: 'design-skill', title: 'Frontend Dev Skill', subtitle: 'prototype', scenario: 'prototype' },
            { id: 'd3-visualization', kind: 'design-skill', title: 'D3 Visualization', subtitle: 'live-artifact', scenario: 'live-artifact' },
          ],
          generatedAt: Date.now(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return baseFetch(input, init);
  }) as any;

  const createProjectSpy = vi.spyOn(designClient, 'createProject').mockResolvedValue({
    project: {
      id: 'dproj-viz-1',
      title: '3D point cloud map',
      scenario: 'webgl',
      entry: 'index.html',
      revision: 'rev-v1',
      createdAt: 1,
      updatedAt: 1,
    },
  } as any);

  const flushMore = async () => {
    await flush();
    await flush();
  };

  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flushMore();

    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-starter-card-more')!.click());
    await flushMore();
    const vizItem = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-more-menu .om-sa-more-item')].find(
      el => el.textContent?.includes('Visualization'),
    )!;
    await act(async () => vizItem.click());
    await flushMore();

    const stripLabels = [...container.querySelectorAll('.om-sa-design-module-card')].map(el => el.textContent?.trim());
    expect(stripLabels).toEqual(['KPI Dashboard', 'Chart & Graph', 'Infographic', 'Diagram & Map', '3D & WebGL']);
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('KPI Dashboard');
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Interactive HTML & SVG');

    // Design Skills pins d3-visualization ahead of generic skills
    const skillsTab = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tabs button')].find(
      el => el.textContent?.includes('Design Skills'),
    )!;
    await act(async () => skillsTab.click());
    await flushMore();
    const firstSkill = container.querySelector('.om-sa-showcase-grid')?.textContent ?? '';
    expect(firstSkill.indexOf('D3 Visualization')).toBeGreaterThan(-1);
    expect(firstSkill.indexOf('D3 Visualization')).toBeLessThan(firstSkill.indexOf('Frontend Dev Skill'));

    // Click 3D & WebGL card -> updates engine to Canvas / WebGL & filters to 3D & WebGL templates
    const webglCard = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-design-module-card')].find(
      el => el.textContent?.includes('3D & WebGL'),
    )!;
    await act(async () => webglCard.click());
    await flushMore();
    expect(container.querySelector('.om-sa-showcase-tabs [data-active="true"]')?.textContent).toContain('3D & WebGL');
    expect(container.querySelector('.om-sa-composer-top-bar')?.textContent).toContain('Canvas / WebGL');
    expect(container.textContent).toContain('3D Shader Stage');

    // Submit blank prompt -> delegates WebGL project creation to the Agent instead of eagerly pre-scaffolding
    await typeInComposer(getComposerEditor(container), 'Build a 3D particle point-cloud explorer');
    await flushMore();
    const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"], .om-sa-send-btn')!;
    await act(async () => sendBtn.click());
    await flushMore();

    expect(createProjectSpy).not.toHaveBeenCalled();
    expect(createdChats[0]?.body?.intent).toBe('visualization');
    expect(turnBodies[0]?.mode).toBe('visualization');
    expect(turnBodies[0]?.hiddenInstructions).toContain('3D & WebGL');
    expect(turnBodies[0]?.hiddenInstructions).toContain('scenario="webgl"');
  } finally {
    createProjectSpy.mockRestore();
  }
});

it('switches Agent, model, thinking level across Antigravity/Claude/Codex and bookmarks favorites in the 3-column model picker', async () => {
  localStorage.removeItem('om.superAgent.favoriteModels.v1');
  localStorage.removeItem('om.superAgent.agentMemory.v1');
  const turnBodies: any[] = [];
  let chatCounter = 0;

  const multiAgents = [
    {
      id: 'antigravity',
      label: 'Antigravity',
      icon: 'antigravity',
      installed: true,
      auth: 'signed-in',
      checkedAt: '2026-11-24T00:00:00.000Z',
      models: [
        { id: 'gemini-4-neon', label: 'Gemini 4 Neon', source: 'cli', reasoning: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', source: 'cli', reasoning: ['low', 'medium', 'high'] },
      ],
    },
    {
      id: 'codex',
      label: 'Codex',
      icon: 'codex',
      installed: true,
      auth: 'signed-in',
      checkedAt: '2026-11-24T00:00:00.000Z',
      models: [
        { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex', source: 'cli', reasoning: ['low', 'medium', 'high', 'xhigh'] },
      ],
    },
    {
      id: 'claude',
      label: 'Claude Code',
      icon: 'claude-code',
      installed: true,
      auth: 'signed-in',
      checkedAt: '2026-11-24T00:00:00.000Z',
      models: [
        { id: 'claude-opus-4-6', label: 'Claude Opus 4.6', source: 'cli', reasoning: ['low', 'medium', 'high'] },
        { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', source: 'cli' },
      ],
    },
  ];

  const json = (data: unknown) =>
    new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.startsWith('/motion-api/settings/agents')) {
      return json({ agents: multiAgents, default: { agent: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' } });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return json({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: multiAgents,
          runnableAgentIds: ['antigravity', 'codex', 'claude'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return json(sampleResources);
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return json({ conversations: [] });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'POST') {
      chatCounter += 1;
      const body = JSON.parse(String(init?.body || '{}'));
      return json({
        conversation: {
          id: `ffff0000-0000-0000-0000-00000000000${chatCounter}`,
          title: 'Model Picker Task',
          engine: body.engine ?? 'antigravity',
          model: body.model,
          reasoning: body.reasoning,
          permissionMode: 'on-request',
          createdAt: 1000,
          updatedAt: 1000,
          state: 'idle',
          messages: [],
          artifacts: [],
          approvals: [],
        },
      });
    }
    const turnMatch = url.match(new RegExp(`^${SUPER_AGENT_API}/chats/([^/]+)/turn$`));
    if (turnMatch && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      turnBodies.push(body);
      return json({
        conversation: {
          id: turnMatch[1],
          title: 'Model Picker Task',
          engine: body.engine,
          model: body.model,
          reasoning: body.reasoning,
          permissionMode: 'on-request',
          createdAt: 1000,
          updatedAt: 2000,
          state: 'running',
          messages: [{ id: 'u-1', role: 'user', text: body.text, createdAt: 2000 }],
          artifacts: [],
          approvals: [],
        },
      });
    }
    return json({});
  }) as any;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={null}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();
  await flush();

  // Trigger shows Antigravity's Gemini 4 Neon + High thinking badge
  const trigger = container.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!;
  expect(trigger).toBeTruthy();
  expect(trigger.textContent).toContain('Gemini 4 Neon');
  expect(trigger.textContent).toContain('High');

  // Open 3-column popover: Thinking level column is visible for Antigravity (not limited to Codex!)
  await act(async () => trigger.click());
  await flush();
  const thinkingOptions = [...document.querySelectorAll('.om-sa-model-thinking-option')].map(el => el.textContent?.trim());
  expect(thinkingOptions).toEqual(['Default', 'Low', 'Medium', 'High', 'Extra']);

  const codexTab = document.querySelector<HTMLButtonElement>('.om-sa-model-rail-btn[aria-label="Codex"]')!;
  expect(codexTab.querySelector('[data-mark="true"] img')?.getAttribute('src')).toContain('codex-mark');
  await act(async () => codexTab.click());
  await flush();
  expect(document.querySelector('.om-sa-model-row-main [data-provider="codex"][data-mark="true"]')).not.toBeNull();
  expect(document.querySelector('.om-sa-model-row-main [data-provider="openai"][data-monochrome="true"]')).not.toBeNull();

  // Open Favorites tab while empty -> one-click CTA bookmarks the active model (Gemini 4 Neon)
  const favTabInitial = document.querySelector<HTMLButtonElement>('.om-sa-model-rail-btn[aria-label="Favorites"]')!;
  expect(favTabInitial).toBeTruthy();
  await act(async () => favTabInitial.click());
  await flush();
  const emptyBookmarkCta = document.querySelector<HTMLButtonElement>('.om-sa-model-empty-cta')!;
  expect(emptyBookmarkCta).toBeTruthy();
  expect(emptyBookmarkCta.textContent).toContain('Bookmark Gemini 4 Neon');
  await act(async () => emptyBookmarkCta.click());
  await flush();
  expect(document.querySelector('.om-sa-model-empty-cta')).toBeNull();
  expect(document.querySelector('.om-sa-model-row-main')?.textContent).toContain('Gemini 4 Neon');
  expect(document.querySelector<HTMLButtonElement>('.om-sa-model-fav-btn')?.getAttribute('title')).toBe('Remove from favorites');

  // Switch left rail to Claude Code, search "Opus", pick Claude Opus 4.6 -> preserves compatible 'high' thinking level
  const claudeTab = document.querySelector<HTMLButtonElement>('.om-sa-model-rail-btn[aria-label="Claude Code"]')!;
  expect(claudeTab).toBeTruthy();
  await act(async () => claudeTab.click());
  await flush();

  const searchInput = document.querySelector<HTMLInputElement>('.om-sa-model-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(searchInput, 'Opus');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
  expect(document.querySelectorAll('.om-sa-model-row-main').length).toBe(1);

  const opusRow = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row-main')].find(
    el => el.textContent?.includes('Claude Opus 4.6'),
  )!;
  await act(async () => opusRow.click());
  await flush();

  // Thinking level column updates to Claude Opus 4.6 (Default, Low, Medium, High) and keeps High selected
  expect([...document.querySelectorAll('.om-sa-model-thinking-option')].map(el => el.textContent?.trim())).toEqual([
    'Default',
    'Low',
    'Medium',
    'High',
  ]);
  expect(document.querySelector('.om-sa-model-thinking-option[data-active]')?.textContent?.trim()).toBe('High');

  // Switch to Favorites tab -> click bookmarked Gemini 4 Neon -> pick Extra (xhigh) thinking level
  const favTab = document.querySelector<HTMLButtonElement>('.om-sa-model-rail-btn[aria-label="Favorites"]')!;
  await act(async () => favTab.click());
  await flush();
  const favNeonRow = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row-main')].find(
    el => el.textContent?.includes('Gemini 4 Neon'),
  )!;
  expect(favNeonRow).toBeTruthy();
  await act(async () => favNeonRow.click());
  await flush();

  const extraOption = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-thinking-option')].find(
    el => el.textContent?.trim() === 'Extra',
  )!;
  expect(extraOption).toBeTruthy();
  await act(async () => extraOption.click());
  await flush();

  // Popover closed, trigger shows Gemini 4 Neon + Extra, and submitting sends engine/model/reasoning cleanly
  expect(document.querySelector('.om-sa-model-grid')).toBeNull();
  expect(trigger.textContent).toContain('Gemini 4 Neon');
  expect(trigger.textContent).toContain('Extra');

  await typeInComposer(getComposerEditor(container), 'Verify Antigravity Extra thinking');
  await flush();
  const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"], .om-sa-send-btn')!;
  await act(async () => sendBtn.click());
  await flush();
  await flush();

  expect(turnBodies[0]?.engine).toBe('antigravity');
  expect(turnBodies[0]?.model).toBe('gemini-4-neon');
  expect(turnBodies[0]?.reasoning).toBe('xhigh');
});

it('shows game validation failures in the step list without relying on an expanded output', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const rowResults = [
    { tool: 'openmotion_game_validate', outputPreview: '{"id":"old","passed":false,"diagnostics":[\n…' },
    { tool: 'openmotion_game_validate', validationPassed: false, outputPreview: 'Truncated MCP output' },
    { tool: 'openmotion_game_validate', outputPreview: '{"passed":true,"diagnostics":[]}' },
    { tool: 'other_tool', outputPreview: '{"passed":false}' },
  ];
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline
          chat={{ ...sampleChat, state: 'idle', approvals: [], artifacts: [], messages: [
            { id: 'user', role: 'user', text: 'Validate game', createdAt: 1000 },
            ...rowResults.map((event, index) => ({
              id: `row-${index}`,
              role: 'tool' as const,
              text: event.tool,
              createdAt: 2000 + index,
              toolEvent: {
                ...event, callId: `call-${index}`,
                label: event.tool === 'other_tool' ? 'Other tool' : 'Validated game build',
                status: 'completed' as const, startedAt: 2000 + index,
              },
            })),
            { id: 'assistant', role: 'assistant', text: 'Done checking', createdAt: 3000 },
          ] }}
          busy={false}
          sending={false}
          engineLabel="Codex"
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    ));
    const toggle = container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
    if (toggle.getAttribute('aria-expanded') === 'false') await act(async () => toggle.click());
    const rows = [...container.querySelectorAll('.om-sa-tool-row')];
    expect(rows.map(row => row.querySelector('.om-sa-tool-label')?.textContent)).toEqual([
      'Game validation failed', 'Game validation failed', 'Validated game build', 'Other tool',
    ]);
    expect(rows.map(row => row.querySelector('.om-sa-tool-status')?.getAttribute('data-status'))).toEqual([
      'failed', 'failed', 'completed', 'completed',
    ]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('formats measured step durations without a minimum or a 60-second remainder', () => {
  expect(formatElapsedDuration(0)).toBe('<1ms');
  expect(formatElapsedDuration(1)).toBe('1ms');
  expect(formatElapsedDuration(8)).toBe('8ms');
  expect(formatElapsedDuration(119_999)).toBe('2m 0s');
});

it('folds intermediate progress notes into WorkLogSection, renders 16:9 game cover deliverable at turn bottom, and routes /motion-api/games links without file errors', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onOpenArtifactId = vi.fn();
  const onOpenWebUrl = vi.fn();
  const onOpenFilePath = vi.fn();
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={{
            ...sampleChat,
            id: 'tidepost-chat',
            intent: 'game',
            state: 'idle',
            projectDir: '/tmp/Library/Application Support/OpenDesign-dev/games/b0789372-b520-472b-acc9-ceca1dabeadf',
            lastTurnUsage: { totalTokens: 2_232_924 },
            approvals: [],
            artifacts: [
              {
                id: 'game:b0789372-b520-472b-acc9-ceca1dabeadf',
                kind: 'game-project',
                title: '潮汐邮差 · Tidepost',
                subtitle: 'platformer · Game Studio',
                projectId: 'b0789372-b520-472b-acc9-ceca1dabeadf',
                url: '/motion-api/games/b0789372-b520-472b-acc9-ceca1dabeadf/play/index.html',
                revision: 'rev-tide',
                createdAt: 2000,
                updatedAt: 5000,
              },
            ],
            turnChangedFiles: {
              u1: [{ action: 'create', path: 'index.html', addedLines: 12, artifactId: 'game:b0789372-b520-472b-acc9-ceca1dabeadf' }],
            },
            messages: [
              { id: 'u1', role: 'user', text: '打造像素平台跳跃游戏', createdAt: 1000 },
              { id: 'a-mid', role: 'assistant', text: '我会用 OpenMotion Game Skill 先搭建跳跃物理。', createdAt: 1500, status: 'completed' },
              {
                id: 't1',
                role: 'tool',
                text: 'Updated game source files',
                createdAt: 2000,
                toolEvent: { callId: 'c1', tool: 'openmotion_game_write_files', label: 'Updated game source files', status: 'completed', startedAt: 2000 },
              },
              {
                id: 'a-final',
                role: 'assistant',
                text: '《潮汐邮差》已可试玩，支持点击 [开始游戏](/motion-api/games/b0789372-b520-472b-acc9-ceca1dabeadf/play/index.html) 直接进入关卡，详见 [验收记录](</tmp/Library/Application Support/OpenDesign-dev/games/b0789372-b520-472b-acc9-ceca1dabeadf/design/verification.md>) 与 `openmotion-game/SKILL.md`。[开始游戏](/motion-api/games/b0789372-b520-472b-acc9-ceca1dabeadf/play/index.html)',
                createdAt: 3000,
                status: 'completed',
              },
            ],
          }}
          busy={false}
          sending={false}
          engineLabel="GPT-5.4"
          onOpenArtifactId={onOpenArtifactId}
          onOpenWebUrl={onOpenWebUrl}
          onOpenFilePath={onOpenFilePath}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    ));

    const outerAssistantText = [...container.querySelectorAll('.om-sa-assistant-content')].map(el => el.textContent).join('\n');
    expect(outerAssistantText).not.toContain('先搭建跳跃物理');
    expect(outerAssistantText).toContain('《潮汐邮差》已可试玩');
    expect(outerAssistantText).toContain('验收记录');
    expect(outerAssistantText).toContain('openmotion-game/SKILL.md');
    expect(outerAssistantText).not.toContain('Application Support');

    const playLink = container.querySelector<HTMLAnchorElement>('.om-sa-assistant-content a[href$="/play/index.html"]')!;
    expect(playLink.className).toBe('om-sa-link');
    await act(async () => playLink.click());
    expect(onOpenWebUrl).toHaveBeenCalledWith('/motion-api/games/b0789372-b520-472b-acc9-ceca1dabeadf/play/index.html');
    expect(onOpenFilePath).not.toHaveBeenCalled();

    const deliverable = container.querySelector('.om-sa-deliverable-card')!;
    expect(deliverable.getAttribute('data-wide-cover')).toBe('true');
    expect(deliverable.textContent).toContain('平台跳跃');
    expect(deliverable.textContent).not.toContain('HTML 游戏');
    expect(deliverable.textContent).not.toContain('Game Studio');
    expect(deliverable.textContent).toContain('开始试玩');

    expect(container.querySelector('.om-sa-turn-meta')?.textContent).not.toContain('2,232,924');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('shows building overlay only while the chat is actively running and defaults portrait game trials to mobile viewport', async () => {
  const { ArtifactBrowserPane } = await import('./ArtifactBrowserPane');
  const buildingGameId = '488898ce-e147-478a-8c5b-65ad17372f46';
  const portraitTemplateId = 'ace-archer-3d';

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if ((url.includes('/motion-api/games') || url.includes('/api/games')) && !url.includes('/play/')) {
      return json({
        games: [
          {
            id: buildingGameId,
            title: '寒刹听雨',
            description: 'Rainy temple 3D boss duel',
            genre: 'casual',
            orientation: 'landscape',
            multiplayer: false,
            maxPlayers: 1,
            status: 'building',
            source: 'mine',
            playUrl: `/api/games/${buildingGameId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-11-26T03:21:42.706Z',
            updatedAt: '2026-11-26T03:35:19.392Z',
          },
          {
            id: portraitTemplateId,
            title: 'Ace Archer',
            description: 'Portrait archer template',
            genre: 'shooter',
            orientation: 'portrait',
            multiplayer: false,
            maxPlayers: 1,
            status: 'published',
            source: 'template',
            playUrl: `/api/games/${portraitTemplateId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-11-25T00:00:00.000Z',
            updatedAt: '2026-11-25T00:00:00.000Z',
          },
        ],
      });
    }
    return json({});
  }) as typeof fetch;

  const buildingArtifact = {
    id: `game:${buildingGameId}`,
    kind: 'game-project' as const,
    title: '寒刹听雨 · 试玩',
    subtitle: 'casual · Game Studio',
    projectId: buildingGameId,
    scenario: 'landscape',
    revision: '2026-11-26T03:35:19.392Z',
    url: `/motion-api/games/${buildingGameId}/play/index.html`,
    createdAt: 1000,
    updatedAt: 2000,
  };
  const portraitTemplateArtifact = {
    id: `game:${portraitTemplateId}`,
    kind: 'game-project' as const,
    title: 'Ace Archer',
    subtitle: 'shooter · Game Studio',
    projectId: portraitTemplateId,
    scenario: 'portrait',
    revision: '2026-11-25T00:00:00.000Z',
    url: `/motion-api/games/${portraitTemplateId}/play/index.html`,
    createdAt: 1000,
    updatedAt: 1000,
  };

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const baseProps = {
    active: true,
    chatId: 'chat-stuck-building',
    artifacts: [buildingArtifact, portraitTemplateArtifact],
    openTabIds: [buildingArtifact.id, portraitTemplateArtifact.id],
    expanded: false,
    workspaceItems: [],
    onSelectTab: vi.fn(),
    onCloseTab: vi.fn(),
    onNewTab: vi.fn(),
    onOpenWebUrl: vi.fn(),
    onOpenArtifact: vi.fn(),
    onOpenResource: vi.fn(),
    onToggleExpand: vi.fn(),
    onClosePane: vi.fn(),
    onAttachArtifact: vi.fn(),
    onOpenInDesignStudio: vi.fn(),
    onOpenInMotionStudio: vi.fn(),
    onOpenInAssets: vi.fn(),
    onOpenInBrandKit: vi.fn(),
  };

  try {
    // 1. While chat is actively running, a `building` game shows the loading placeholder.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning={true} activeTabId={buildingArtifact.id} />
      </I18nProvider>,
    ));
    await flush();
    expect(container.querySelector('.om-sa-game-draft-stage')).not.toBeNull();
    expect(container.querySelector(`iframe[title="${buildingArtifact.title}"]`)).toBeNull();

    // 2. Once the chat is idle, a workspace game left in `building` renders its playable iframe instead of hanging forever.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning={false} activeTabId={buildingArtifact.id} />
      </I18nProvider>,
    ));
    await flush();
    expect(container.querySelector('.om-sa-game-draft-stage')).toBeNull();
    const buildingFrame = container.querySelector<HTMLIFrameElement>(`iframe[title="${buildingArtifact.title}"]`);
    expect(buildingFrame).not.toBeNull();
    expect(buildingFrame?.closest('.om-sa-iframe-stage')?.getAttribute('data-viewport')).toBe('desktop');

    // 3. Switching to a portrait template trial defaults to the mobile (9:16) viewport automatically.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning={false} activeTabId={portraitTemplateArtifact.id} />
      </I18nProvider>,
    ));
    await flush();
    const portraitFrame = container.querySelector<HTMLIFrameElement>('iframe[title="Ace Archer"]');
    expect(portraitFrame).not.toBeNull();
    expect(portraitFrame?.closest('.om-sa-iframe-stage')?.getAttribute('data-viewport')).toBe('mobile');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('keeps a remix copy playable without a preview overlay while the Agent edits it', async () => {
  const { ArtifactBrowserPane } = await import('./ArtifactBrowserPane');
  const copyId = 'copy-of-catch-goose';
  const scratchId = 'scratch-built-game';
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const card = (id: string, remixOf: string | null) => ({
    id, title: id, description: 'A game', genre: 'casual', orientation: 'landscape', multiplayer: false, maxPlayers: 1,
    status: 'building', source: 'mine', remixOf, playUrl: `/api/games/${id}/play/index.html`, plays: 0, likes: 0, dislikes: 0,
    createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z',
  });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if ((url.includes('/motion-api/games') || url.includes('/api/games')) && !url.includes('/play/')) {
      return json({ games: [card(copyId, 'catch-goose-3d'), card(scratchId, null)] });
    }
    return json({});
  }) as typeof fetch;
  const artifact = (id: string) => ({
    id: `game:${id}`, kind: 'game-project' as const, title: id, subtitle: 'casual · Game Studio', projectId: id, scenario: 'landscape',
    revision: '2026-11-30T00:00:00.000Z', url: `/motion-api/games/${id}/play/index.html`, createdAt: 1000, updatedAt: 1000,
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const baseProps = {
    active: true, chatId: 'chat-editing-copy', artifacts: [artifact(copyId), artifact(scratchId)],
    openTabIds: [`game:${copyId}`, `game:${scratchId}`], expanded: false, workspaceItems: [],
    onSelectTab: vi.fn(), onCloseTab: vi.fn(), onNewTab: vi.fn(), onOpenWebUrl: vi.fn(), onOpenArtifact: vi.fn(), onOpenResource: vi.fn(),
    onToggleExpand: vi.fn(), onClosePane: vi.fn(), onAttachArtifact: vi.fn(), onOpenInDesignStudio: vi.fn(), onOpenInMotionStudio: vi.fn(),
    onOpenInAssets: vi.fn(), onOpenInBrandKit: vi.fn(),
  };
  try {
    // With project files (a remix copy): the game stays playable and nothing is overlaid on it;
    // the Agent explains the edit in the conversation instead.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning activeTabId={`game:${copyId}`} />
      </I18nProvider>,
    ));
    await flush();
    expect(container.querySelector('.om-sa-game-draft-stage')).toBeNull();
    expect(container.querySelector(`iframe[title="${copyId}"]`)).not.toBeNull();
    expect(container.querySelector('.om-sa-game-edit-progress')).toBeNull();
    expect(container.textContent).not.toContain('Play it now');

    // Without project files (built from a brief): the existing waiting state is unchanged.
    await act(async () => root.render(
      <I18nProvider>
        <ArtifactBrowserPane {...baseProps} chatRunning activeTabId={`game:${scratchId}`} />
      </I18nProvider>,
    ));
    await flush();
    expect(container.querySelector('.om-sa-game-draft-stage')).not.toBeNull();
    expect(container.querySelector(`iframe[title="${scratchId}"]`)).toBeNull();
    expect(container.querySelector('.om-sa-game-edit-progress')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('keeps the game building overlay mounted while a chat is waiting on approval', async () => {
  clearSuperAgentCache();
  const waitingChatId = 'chat-waiting-approval-game';
  const buildingGameId = 'game-waiting-approval';
  const gameArtifact = {
    id: `game:${buildingGameId}`,
    kind: 'game-project' as const,
    title: 'Waiting Build Game',
    subtitle: 'casual · Game Studio',
    projectId: buildingGameId,
    scenario: 'landscape',
    revision: '2026-11-26T06:00:00.000Z',
    url: `/motion-api/games/${buildingGameId}/play/index.html`,
    createdAt: 1000,
    updatedAt: 2000,
  };
  const waitingChat: SuperAgentChat = {
    ...sampleChat,
    id: waitingChatId,
    title: 'Waiting Build',
    intent: 'game',
    state: 'waiting',
    activeArtifactId: gameArtifact.id,
    artifacts: [gameArtifact],
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes(`${SUPER_AGENT_API}/chats/${waitingChatId}`)) return Response.json({ conversation: waitingChat });
    if (url.includes(`${SUPER_AGENT_API}/chats`)) return Response.json({ conversations: [summarizeSuperAgentChat(waitingChat)] });
    if ((url.includes('/motion-api/games') || url.includes('/api/games')) && !url.includes('/play/')) {
      return Response.json({
        games: [
          {
            id: buildingGameId,
            title: 'Waiting Build Game',
            description: 'Building while waiting on generation approval',
            genre: 'casual',
            orientation: 'landscape',
            multiplayer: false,
            maxPlayers: 1,
            status: 'building',
            source: 'mine',
            playUrl: `/api/games/${buildingGameId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-11-26T06:00:00.000Z',
            updatedAt: '2026-11-26T06:00:00.000Z',
          },
        ],
      });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={waitingChatId}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const viewerToggle = [...document.querySelectorAll('button')].find(
    b => b.getAttribute('aria-label') === 'Artifact Viewer',
  ) as HTMLButtonElement;
  expect(viewerToggle).toBeTruthy();
  await act(async () => viewerToggle.click());
  await vi.waitFor(async () => {
    await flush();
    expect(document.querySelector('.om-sa-viewer .om-sa-game-draft-stage')).not.toBeNull();
  }, { timeout: 3000 });
  expect(document.querySelector(`.om-sa-viewer iframe[title="${gameArtifact.title}"]`)).toBeNull();
});

it('opens the Artifact Viewer publish panel directly from the game deliverable hero card and keeps Publish toggle synced', async () => {
  clearSuperAgentCache();
  resetGamePublishStore();
  const chatId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const gameId = 'gold-jar-publish-card';
  const gameArtifact: SuperAgentChat['artifacts'][number] = {
    id: `game:${gameId}`,
    kind: 'game-project',
    title: 'Gold Jar',
    subtitle: 'casual · Playable ad',
    playableAd: true,
    scenario: 'portrait',
    projectId: gameId,
    entry: 'index.html',
    url: `/motion-api/games/${gameId}/play/index.html`,
    createdAt: 1002,
    updatedAt: 1002,
  };
  const chat: SuperAgentChat = {
    ...sampleChat,
    id: chatId,
    title: 'Gold Jar',
    intent: 'game',
    state: 'idle',
    approvals: [],
    messages: [
      { id: 'm1', role: 'user', text: 'Make a vertical pin-pulling gold jar game', createdAt: 1001 },
      {
        id: 'm2',
        role: 'tool',
        text: 'Created game',
        createdAt: 1002,
        toolEvent: {
          callId: 'c1',
          tool: 'openmotion_game_create',
          label: 'Create game',
          status: 'done',
          artifactId: gameArtifact.id,
        },
      },
      { id: 'm3', role: 'assistant', text: 'Gold Jar is ready.', createdAt: 1003 },
    ],
    artifacts: [gameArtifact],
    activeArtifactId: gameArtifact.id,
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: [summarizeSuperAgentChat(chat)] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: chat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && init?.method === 'PATCH') {
      return json({ conversation: chat });
    }
    if (url === '/motion-api/games') {
      return json({
        games: [
          {
            id: gameId,
            title: 'Gold Jar',
            description: 'Pin-pulling game',
            genre: 'casual',
            orientation: 'portrait',
            multiplayer: false,
            maxPlayers: 1,
            status: 'ready',
            source: 'mine',
            playUrl: `/motion-api/games/${gameId}/play/index.html`,
            plays: 0,
            likes: 0,
            dislikes: 0,
            createdAt: '2026-11-27T00:00:00.000Z',
            updatedAt: '2026-11-27T00:00:00.000Z',
          },
        ],
      });
    }
    if (url === '/motion-api/settings/account') {
      return json({ state: 'signed-out' });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const cardPublishBtn = () => container.querySelector<HTMLButtonElement>('.om-sa-deliverable-card[data-layout="hero"] .om-sa-deliverable-publish-btn');
  const viewerPublishBtn = () => container.querySelector<HTMLButtonElement>('.om-sa-viewer .om-sa-publish-trigger');
  const publishPanel = () => container.querySelector('aside[aria-label="Publish panel"]');

  await vi.waitFor(() => expect(cardPublishBtn()).toBeTruthy());
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  expect(publishPanel()).toBeNull();
  expect(cardPublishBtn()?.getAttribute('aria-pressed')).toBe('false');

  // Click Publish on the hero deliverable card -> opens viewer AND publish panel immediately
  await act(async () => cardPublishBtn()!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(publishPanel()).toBeTruthy();
  }, { timeout: 3000 });
  expect(publishPanel()?.querySelector('[role="radio"][aria-label="itch.io"]')).toBeTruthy();
  expect(cardPublishBtn()?.getAttribute('aria-pressed')).toBe('true');
  expect(viewerPublishBtn()?.getAttribute('aria-pressed')).toBe('true');

  // Click Publish on the card again -> toggles publish panel closed, keeping both buttons in sync
  await act(async () => cardPublishBtn()!.click());
  expect(publishPanel()).toBeNull();
  expect(cardPublishBtn()?.getAttribute('aria-pressed')).toBe('false');
  expect(viewerPublishBtn()?.getAttribute('aria-pressed')).toBe('false');
});

it('handles mode switching, tab release, publish state cleanup, and session transitions without leaks or regressions', async () => {
  const GAME_CHAT_ID = '55555555-5555-5555-5555-555555555555';
  const CODING_CHAT_ID = '66666666-6666-6666-6666-666666666666';
  const deleteUrls: string[] = [];

  const gameChat: SuperAgentChat = {
    id: GAME_CHAT_ID,
    title: 'Game Mode Build',
    intent: 'game',
    engine: 'codex',
    model: 'default',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'idle',
    messages: [{ id: 'gm-1', role: 'user', text: 'Build arena game', createdAt: 1001 }],
    artifacts: [
      {
        id: 'game:arena-1',
        kind: 'game-project',
        projectId: 'arena-1',
        title: 'Arena One',
        url: '/motion-api/games/arena-1/play/index.html',
        createdAt: 1002,
        updatedAt: 1002,
        presentedAt: 1002,
      },
    ],
    activeArtifactId: 'game:arena-1',
    approvals: [],
  };
  const codingChat: SuperAgentChat = {
    id: CODING_CHAT_ID,
    title: 'Coding App Task',
    intent: 'coding',
    engine: 'codex',
    model: 'default',
    permissionMode: 'auto',
    createdAt: 1100,
    updatedAt: 2100,
    state: 'idle',
    messages: [{ id: 'cm-1', role: 'user', text: 'Fix API handler', createdAt: 1101 }],
    artifacts: [
      {
        id: 'design:cproj-1',
        kind: 'design-project',
        projectId: 'cproj-1',
        title: 'API Docs App',
        entry: 'index.html',
        revision: 'r1',
        url: '/motion-api/design/raw/cproj-1/index.html?rev=r1',
        createdAt: 1102,
        updatedAt: 1102,
        presentedAt: 1102,
      },
    ],
    activeArtifactId: 'design:cproj-1',
    approvals: [],
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (init?.method === 'DELETE' && url.includes('/browser/')) {
      deleteUrls.push(url);
      return json({ closed: true });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/chats`)) {
      const path = new URL(url, 'http://localhost').pathname;
      if (path === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
        return json({
          conversations: [summarizeSuperAgentChat(gameChat), summarizeSuperAgentChat(codingChat)],
        });
      }
      if (path === `${SUPER_AGENT_API}/chats/${GAME_CHAT_ID}`) {
        return json({ conversation: gameChat });
      }
      if (path === `${SUPER_AGENT_API}/chats/${CODING_CHAT_ID}`) {
        return json({ conversation: codingChat });
      }
    }
    if (url.includes('/games/arena-1/meta')) {
      return json({ id: 'arena-1', title: 'Arena One', source: 'mine', orientation: 'landscape', trailerUrl: null });
    }
    if (url.includes('/games/arena-1/preview-url')) {
      return json({ url: '/motion-api/games/arena-1/play/index.html' });
    }
    if (url.includes('/api/games/publish/wechat/status')) {
      return json({ state: 'signed-out' });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  let switchChat!: (id: string | null) => void;
  function Harness() {
    const [cid, setCid] = useState<string | null>(GAME_CHAT_ID);
    switchChat = setCid;
    return (
      <SuperAgentWorkspace
        active
        chatId={cid}
        onChatIdChange={next => setCid(next)}
        onOpenDesignProject={vi.fn()}
        onOpenMotionProject={vi.fn()}
        onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()}
        onOpenAgentSettings={vi.fn()}
        onOpenMcp={vi.fn()}
      />
    );
  }

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>,
    );
  });
  await flush();

  // 1. Open the Game Studio viewer and use Publish on game:arena-1.
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('button[aria-label="Artifact Viewer"]')).toBeTruthy();
  }, { timeout: 3000 });
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Artifact Viewer"]')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-viewer')?.getAttribute('data-studio-mode')).toBe('game');
  }, { timeout: 3000 });
  const publishAction = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-actions button[aria-label="Publish"]')!;
  await act(async () => publishAction.click());
  await flush();
  expect(container.querySelector('aside[aria-label="Publish panel"]')).toBeTruthy();

  // Switch back to Preview before using the browser switcher capsule
  const previewTab = container.querySelector<HTMLButtonElement>('.om-sa-game-studio-tab[data-tab-id="preview"]')!;
  await act(async () => previewTab.click());
  await flush();
  expect(container.querySelector('aside[aria-label="Publish panel"]')).toBeNull();

  // 2. Open New Tab and navigate to a local preview web page inside Game mode, then switch back to New Tab
  const switcher1 = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcher1.click());
  await flush();
  await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-game-newtab-action')!.click());
  await flush();
  const searchInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(searchInput, 'docs.example.com');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    searchInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('[data-testid="mock-web-browser"]')?.textContent).toContain('https://docs.example.com/');
  }, { timeout: 3000 });

  // 3. Switch to New Tab view, open switcher, close background game tab -> closing background tab resets Publish state cleanly
  const switcher2 = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcher2.click());
  await flush();
  await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-game-newtab-action')!.click());
  await flush();
  const switcherOnNewTab = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcherOnNewTab.click());
  await flush();
  const arenaCloseBtn = [...document.querySelectorAll('.om-sa-game-tab-row')]
    .find(row => row.textContent?.includes('Arena One'))!
    .querySelector<HTMLButtonElement>('.om-sa-game-tab-close')!;
  await act(async () => arenaCloseBtn.click());
  await flush();
  expect(container.querySelector('.om-sa-viewer')).toBeTruthy();
  expect(container.querySelector('.om-sa-newtab')).toBeTruthy();

  // 4. Switching from Game chat to Coding chat resets studioMode to 'default' and releases open local preview web tabs
  await act(async () => {
    switchChat(CODING_CHAT_ID);
  });
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('.om-sa-viewer')?.getAttribute('data-studio-mode')).toBe('default');
  }, { timeout: 3000 });
  expect(deleteUrls.some(u => u.includes('/motion-api/super-agent/browser/preview-'))).toBe(true);

  // 5. In default (non-game) mode, opening a web URL from New Tab creates a local preview tab without mutating chat.artifacts
  const defaultNewTabBtn = container.querySelector<HTMLButtonElement>('.om-sa-new-tab-btn')!;
  await act(async () => defaultNewTabBtn.click());
  await flush();
  const defaultSearchInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(defaultSearchInput, 'https://vite.dev');
    defaultSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
    defaultSearchInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector('[data-testid="mock-web-browser"]')?.textContent).toContain('https://vite.dev/');
  }, { timeout: 3000 });

  // Clicking "New task" releases that default-mode local preview web tab cleanly
  deleteUrls.length = 0;
  const newTaskBtn = container.querySelector<HTMLButtonElement>('.om-sa-new-chat-btn')!;
  await act(async () => newTaskBtn.click());
  await flush();
  expect(deleteUrls.some(u => u.includes('/motion-api/super-agent/browser/preview-'))).toBe(true);
});

it('preserves a standalone Game mode preview web tab across chatId creation (null -> uuid) without duplicating artifacts', async () => {
  const CREATED_CHAT_ID = '77777777-7777-7777-7777-777777777777';
  let createdChat: SuperAgentChat | null = null;
  let capturedEndpointBefore: string | null = null;

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url === `${SUPER_AGENT_API}/chats` && init?.method === 'POST') {
      createdChat = {
        id: CREATED_CHAT_ID,
        title: 'Game Ref Chat',
        intent: 'game',
        engine: 'codex',
        model: 'default',
        permissionMode: 'auto',
        createdAt: 1000,
        updatedAt: 1000,
        state: 'running',
        messages: [],
        artifacts: [],
        approvals: [],
      };
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CREATED_CHAT_ID}/turn` && init?.method === 'POST') {
      createdChat = {
        ...createdChat!,
        state: 'idle',
        messages: [{ id: 'u-1', role: 'user', text: 'Build something inspired by this site', createdAt: 1005 }],
      };
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${CREATED_CHAT_ID}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: createdChat });
    }
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: createdChat ? [summarizeSuperAgentChat(createdChat)] : [] });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  window.history.replaceState(null, '', '/agent?mode=game');
  function Harness() {
    const [cid, setCid] = useState<string | null>(null);
    return (
      <SuperAgentWorkspace
        active
        requestedMode="game"
        chatId={cid}
        onChatIdChange={next => setCid(next)}
        onOpenDesignProject={vi.fn()}
        onOpenMotionProject={vi.fn()}
        onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()}
        onOpenAgentSettings={vi.fn()}
        onOpenMcp={vi.fn()}
      />
    );
  }

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>,
    );
  });
  await flush();

  // Open viewer via a template card, then open a standalone web tab from New Tab
  const playBtn = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover')!;
  await act(async () => playBtn.click());
  await flush();
  const switcher = container.querySelector<HTMLButtonElement>('button[aria-label="Switch preview tab or enter URL"]')!;
  await act(async () => switcher.click());
  await flush();
  await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-game-newtab-action')!.click());
  await flush();
  const searchInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(searchInput, 'https://phaser.io');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    searchInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await flush();
    const browserEl = container.querySelector('[data-testid="mock-web-browser"]');
    expect(browserEl?.textContent).toContain('https://phaser.io/');
    capturedEndpointBefore = browserEl?.getAttribute('data-endpoint') ?? null;
  }, { timeout: 3000 });
  expect(capturedEndpointBefore).toContain('/motion-api/super-agent/browser/preview-');

  // Now send a prompt to create the chat -> chatId transitions null -> CREATED_CHAT_ID
  const input = getComposerEditor(container);
  await typeInComposer(input, 'Build something inspired by this site');
  const sendBtn = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  await act(async () => sendBtn.click());
  await vi.waitFor(async () => {
    await flush();
    expect(createdChat).not.toBeNull();
  }, { timeout: 3000 });

  const endpointAfter = container.querySelector('[data-testid="mock-web-browser"]')?.getAttribute('data-endpoint');
  expect(endpointAfter).toBe(capturedEndpointBefore);
  expect(createdChat!.artifacts).toHaveLength(0);
});

it('keeps background SSE connected while a running chat is hidden (e.g. visiting Settings) and refreshes fresh state on return', async () => {
  clearSuperAgentCache();
  const runningChatId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  let serverChat: SuperAgentChat = {
    ...sampleChat,
    id: runningChatId,
    title: 'Background Game Task',
    intent: 'game',
    state: 'running',
    approvals: [],
    turnActivity: { phase: 'thinking', label: 'Codex', startedAt: 1000, updatedAt: 1000 },
    messages: [{ id: 'u1', role: 'user', text: 'Build a game', createdAt: 1000 }],
    artifacts: [],
  };

  let chatFetchCount = 0;
  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: [summarizeSuperAgentChat(serverChat)] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${runningChatId}` && (!init?.method || init.method === 'GET')) {
      chatFetchCount += 1;
      return json({ conversation: serverChat });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  const renderProps = (active: boolean, chatId: string | null) => (
    <I18nProvider initialLocale="en">
      <SuperAgentWorkspace
        active={active}
        chatId={chatId}
        onChatIdChange={vi.fn()}
        onOpenDesignProject={vi.fn()}
        onOpenMotionProject={vi.fn()}
        onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()}
        onOpenAgentSettings={vi.fn()}
        onOpenMcp={vi.fn()}
      />
    </I18nProvider>
  );

  await act(async () => root.render(renderProps(true, runningChatId)));
  await flush();
  expect(chatFetchCount).toBeGreaterThanOrEqual(1);
  const fetchesBeforeSettings = chatFetchCount;
  const esCountWhileActive = MockEventSource.instances.length;

  // Navigate to Settings: active becomes false and route chatId becomes null, while task is still running.
  await act(async () => root.render(renderProps(false, null)));
  await flush();

  // Verify an EventSource targeting the running chat stays registered while hidden.
  expect(MockEventSource.instances.length).toBeGreaterThan(esCountWhileActive);
  const hiddenSse = MockEventSource.instances.at(-1)!;
  expect(hiddenSse.url).toContain(`/chats/${runningChatId}/events`);
  expect(hiddenSse.closed).toBe(false);

  // Dispatch a live SSE frame while hidden to prove the background view updates without re-entering the route.
  serverChat = {
    ...serverChat,
    state: 'idle',
    turnActivity: undefined,
    updatedAt: 2000,
    messages: [
      ...serverChat.messages,
      { id: 'a1', role: 'assistant', text: 'Game finished in background.', createdAt: 2000 },
    ],
  };
  await act(async () => {
    for (const fn of hiddenSse.listeners.get('chat') ?? []) {
      fn({ data: JSON.stringify(serverChat) } as MessageEvent);
    }
  });
  expect(container.textContent).toContain('Game finished in background.');

  // Return to Super Agent: must also fetch fresh state (bypassing stale cache).
  await act(async () => root.render(renderProps(true, runningChatId)));
  await flush();
  expect(chatFetchCount).toBeGreaterThan(fetchesBeforeSettings);
  expect(container.textContent).toContain('Game finished in background.');
});

it('displays localized reasoning level in the model picker trigger including before model metadata loads', async () => {
  clearSuperAgentCache();
  const chatId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const chatWithReasoning: SuperAgentChat = {
    ...sampleChat,
    id: chatId,
    title: 'Reasoning display test',
    engine: 'codex',
    model: 'custom-reasoning-model',
    reasoning: 'medium',
    state: 'idle',
    approvals: [],
    messages: [{ id: 'u1', role: 'user', text: 'Hello', createdAt: 1000 }],
    artifacts: [],
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: [summarizeSuperAgentChat(chatWithReasoning)] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: chatWithReasoning });
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const zhBadge = container.querySelector<HTMLElement>('.om-sa-model-trigger-sub[data-tone="reasoning"]');
  expect(zhBadge).toBeTruthy();
  expect(zhBadge?.textContent).toBe('中等');
});

it('opens inline 3D and audio library asset links in native 3D and audio viewers instead of WebBrowser', async () => {
  clearSuperAgentCache();
  const chatId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const audioArtifact: SuperAgentArtifact = {
    id: 'asset:bgm-1:v1',
    kind: 'asset-audio',
    title: 'Pond BGM',
    subtitle: 'audio',
    assetId: 'bgm-1',
    versionId: 'v1',
    url: '/motion-api/assets/bgm-1/versions/v1/file',
    downloadUrl: '/motion-api/assets/bgm-1/versions/v1/file?download=1',
    createdAt: 1000,
    updatedAt: 1000,
  };
  const chatWithAssetLinks: SuperAgentChat = {
    ...sampleChat,
    id: chatId,
    title: 'Duck game assets',
    state: 'idle',
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Create duck assets', createdAt: 1000 },
      {
        id: 'a1',
        role: 'assistant',
        text: 'Ready: [3D Duck](/motion-api/assets/duck-3d/versions/v1/media) and [Pond BGM](/motion-api/assets/bgm-1/versions/v1/media).',
        createdAt: 1500,
      },
    ],
    artifacts: [audioArtifact],
    activeArtifactId: undefined,
  };

  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url === `${SUPER_AGENT_API}/chats` && (!init?.method || init.method === 'GET')) {
      return json({ conversations: [summarizeSuperAgentChat(chatWithAssetLinks)] });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && (!init?.method || init.method === 'GET')) {
      return json({ conversation: chatWithAssetLinks });
    }
    if (url === `${SUPER_AGENT_API}/chats/${chatId}` && init?.method === 'PATCH') {
      return json({ conversation: chatWithAssetLinks });
    }
    if (url.endsWith('/phase1/call') && init?.method === 'POST') {
      const payload = JSON.parse(String(init.body ?? '{}')) as {
        name?: string;
        arguments?: { action?: string; assetId?: string };
      };
      if (payload.name === 'openmotion_assets_use' && payload.arguments?.action === 'get' && payload.arguments?.assetId === 'duck-3d') {
        return json({
          asset: {
            id: 'duck-3d',
            name: '3D Duck Model',
            modality: '3d',
            currentVersionId: 'v1',
            createdAt: 1000,
            updatedAt: 1000,
            versions: [{
              id: 'v1',
              assetId: 'duck-3d',
              modality: '3d',
              source: 'generated',
              model: 'tripo',
              filename: 'duck.glb',
              mimeType: 'model/gltf-binary',
              bytes: 1024,
              createdAt: 1000,
            }],
          },
        });
      }
    }
    return baseFetch(input, init);
  }) as typeof fetch;

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={chatId}
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  await flush();

  const links = [...container.querySelectorAll<HTMLAnchorElement>('.om-sa-link')];
  const duckLink = links.find(link => link.textContent?.includes('3D Duck'));
  const bgmLink = links.find(link => link.textContent?.includes('Pond BGM'));
  expect(duckLink).toBeTruthy();
  expect(bgmLink).toBeTruthy();

  await act(async () => {
    duckLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
  await flush();
  await flush();

  // Inline media links open in the centered SupportingAssetLightbox aligned with SupportingAssetsSection.
  expect(document.querySelector('.om-sa-lightbox-popup .om-game-preview-inspector')).not.toBeNull();
  expect(container.querySelector('.om-sa-viewer')).toBeNull();
  expect(container.querySelector('.om-sa-web-stage')).toBeNull();

  // Clicking "Open in Viewer" inside the lightbox hands off to the split ArtifactBrowserPane on demand.
  const openInViewerBtn = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-lightbox-actions button')].find(
    btn => btn.textContent?.includes('Open in Viewer'),
  );
  expect(openInViewerBtn).toBeTruthy();
  await act(async () => {
    openInViewerBtn!.click();
  });
  await flush();
  expect(document.querySelector('.om-sa-lightbox-popup')).toBeNull();
  expect(container.querySelector('.om-sa-viewer .om-game-preview-inspector')).not.toBeNull();

  // Clicking an inline audio link opens the compact audio lightbox without hijacking the viewer pane.
  await act(async () => {
    bgmLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
  await flush();

  const audio = document.querySelector<HTMLAudioElement>('.om-sa-lightbox-popup--audio .om-sa-audio-row audio');
  expect(audio).not.toBeNull();
  expect(audio?.getAttribute('src')).toBe('/motion-api/assets/bgm-1/versions/v1/file');
  expect(container.querySelector('.om-sa-web-stage')).toBeNull();
});
