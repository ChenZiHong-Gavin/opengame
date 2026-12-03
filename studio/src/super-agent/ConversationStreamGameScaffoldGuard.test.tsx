// @vitest-environment happy-dom
// Verifies that ConversationStream skips pre-scaffolding empty drafts when the selected engine is
// offline/uninstalled/signed-out, and cleans up + suppresses game_create_result when onSend rejects.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import type { LocalAgent } from '../../../shared/local-agents';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { canPreScaffoldForEngine, ConversationStream } from './ConversationStream';

const trackedEvents: { event: string; properties: Record<string, unknown> }[] = [];
vi.mock('../motion/tracking', () => ({
  trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => {
    trackedEvents.push({ event, properties });
    return 'queued';
  }),
}));

const { loadReportingTransport } = await import('../motion/reporting');
await loadReportingTransport();

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const flush = async () => {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  trackedEvents.length = 0;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('canPreScaffoldForEngine allows ready/unknown engines and blocks offline, uninstalled, or signed-out engines', () => {
  const readyCodex = { id: 'codex', installed: true, auth: 'signed-in' as const };
  const unknownClaude = { id: 'claude', installed: true, auth: 'unknown' as const };
  const signedOutCodex = { id: 'codex', installed: true, auth: 'signed-out' as const };
  const uninstalledOpencode = { id: 'opencode', installed: false, auth: 'signed-out' as const };

  expect(canPreScaffoldForEngine({ runtimeOnline: false, agents: [readyCodex], engine: 'codex' })).toBe(false);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [signedOutCodex], engine: 'codex' })).toBe(false);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [uninstalledOpencode], engine: 'opencode' })).toBe(false);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [readyCodex], engine: 'claude' })).toBe(false);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [], engine: 'codex' })).toBe(true);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [readyCodex], engine: 'codex' })).toBe(true);
  expect(canPreScaffoldForEngine({ runtimeOnline: true, agents: [unknownClaude], engine: 'claude' })).toBe(true);
});

function renderForSubmit(options: {
  agents: LocalAgent[];
  engine: string;
  onSendResult: boolean;
  promptText?: string;
  gameTemplateSeed?: { id: number; game: GameCard };
}) {
  const sends: { text: string; meta?: Record<string, unknown> }[] = [];
  act(() => {
    root!.render(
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
          {...(options.promptText !== undefined ? { draftSeed: { id: 1, text: options.promptText } } : {})}
          {...(options.gameTemplateSeed ? { gameTemplateSeed: options.gameTemplateSeed } : {})}
          agents={options.agents}
          selection={{ engine: options.engine, model: 'default', reasoning: 'default' }}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={async (text, meta) => {
            sends.push({ text, meta: meta as Record<string, unknown> });
            return options.onSendResult;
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
  return { sends };
}

async function clickSend() {
  await flush();
  const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn');
  expect(sendBtn).toBeTruthy();
  expect(sendBtn!.disabled).toBe(false);
  await act(async () => { sendBtn!.click(); });
  await flush();
  await flush();
}

it('skips gameApi.create and game_create_result when the selected engine is signed out while another agent is runnable', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (url.includes('/motion-api/games')) {
      return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [
      { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-out', models: [] },
      { id: 'claude', label: 'Claude', icon: 'claude', installed: true, auth: 'signed-in', models: [] },
    ],
    engine: 'codex',
    onSendResult: true,
    promptText: 'Build a retro space shooter',
  });
  await clickSend();

  expect(sends).toHaveLength(1);
  expect(sends[0].text).toContain('Build a retro space shooter');
  expect(fetchCalls.some(call => call.method === 'POST' && /\/motion-api\/games\/?$/.test(call.url))).toBe(false);
  expect(trackedEvents.filter(e => e.event === 'game_create_result')).toHaveLength(0);
});

it('deletes the scaffolded draft and suppresses game_create_result when onSend returns false', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  const createdId = 'draft-orphan-001';
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (method === 'POST' && /\/motion-api\/games\/?$/.test(url)) {
      return new Response(JSON.stringify({
        game: {
          id: createdId,
          title: 'Build a puzzle',
          description: 'Build a puzzle',
          genre: 'casual',
          style: null,
          setting: null,
          multiplayer: false,
          maxPlayers: 1,
          orientation: 'portrait',
          playableAd: true,
          status: 'draft',
          cover: null,
          playUrl: `/api/games/${createdId}/play/index.html`,
          plays: 0,
          likes: 0,
          dislikes: 0,
          reaction: 0,
          favorite: false,
          source: 'mine',
          remixOf: null,
          controls: '',
          createdAt: '2026-12-02T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
        },
        agentInstruction: `Build game ${createdId}`,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (method === 'DELETE' && url.includes(`/motion-api/games/${createdId}`)) {
      return new Response(JSON.stringify({ deleted: true, id: createdId }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/motion-api/games')) {
      return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult: false,
    promptText: 'Build a puzzle',
  });
  await clickSend();

  expect(sends).toHaveLength(1);
  expect(fetchCalls.some(call => call.method === 'POST' && /\/motion-api\/games\/?$/.test(call.url))).toBe(true);
  expect(fetchCalls.some(call => call.method === 'DELETE' && call.url.includes(`/motion-api/games/${createdId}`))).toBe(true);
  expect(trackedEvents.filter(e => e.event === 'game_create_result')).toHaveLength(0);
});

it('reports game_create_result after onSend succeeds without deleting the draft', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  const createdId = 'draft-ok-002';
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (method === 'POST' && /\/motion-api\/games\/?$/.test(url)) {
      return new Response(JSON.stringify({
        game: {
          id: createdId,
          title: 'Build a racer',
          description: 'Build a racer',
          genre: 'racing',
          style: null,
          setting: null,
          multiplayer: false,
          maxPlayers: 1,
          orientation: 'portrait',
          playableAd: true,
          status: 'draft',
          cover: null,
          playUrl: `/api/games/${createdId}/play/index.html`,
          plays: 0,
          likes: 0,
          dislikes: 0,
          reaction: 0,
          favorite: false,
          source: 'mine',
          remixOf: null,
          controls: '',
          createdAt: '2026-12-02T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
        },
        agentInstruction: `Build game ${createdId}`,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/motion-api/games')) {
      return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    engine: 'codex',
    onSendResult: true,
    promptText: 'Build a racer',
  });
  await clickSend();

  expect(sends).toHaveLength(1);
  expect(fetchCalls.some(call => call.method === 'DELETE')).toBe(false);
  const creates = trackedEvents.filter(e => e.event === 'game_create_result');
  expect(creates).toHaveLength(1);
  expect(creates[0].properties.outcome).toBe('success');
  expect(creates[0].properties.create_route).toBe('brief');
  expect(creates[0].properties.game_id).toBe(createdId);
});

it('still materializes a playable built-in template remix copy when the selected engine is signed out', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  const remixedId = 'remix-copy-003';
  const localTemplate: GameCard = {
    id: 'lantern-hop',
    title: 'Lantern Hop',
    description: 'Hop across lanterns',
    genre: 'platformer',
    style: 'pixel',
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    cover: null,
    playUrl: '/api/games/lantern-hop/play/index.html',
    plays: 10,
    likes: 2,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Arrow keys',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (method === 'POST' && url.includes('/motion-api/games/lantern-hop/remix')) {
      return new Response(JSON.stringify({
        game: {
          ...localTemplate,
          id: remixedId,
          source: 'mine',
          status: 'draft',
          remixOf: 'lantern-hop',
          playUrl: `/api/games/${remixedId}/play/index.html`,
        },
        agentInstruction: `Remix game ${remixedId}`,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/motion-api/games')) {
      return new Response(JSON.stringify({ games: [localTemplate] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [
      { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-out', models: [] },
      { id: 'claude', label: 'Claude', icon: 'claude', installed: true, auth: 'signed-in', models: [] },
    ],
    engine: 'codex',
    onSendResult: true,
    gameTemplateSeed: { id: 1, game: localTemplate },
  });
  await clickSend();

  expect(fetchCalls.some(call => call.method === 'POST' && call.url.includes('/motion-api/games/lantern-hop/remix'))).toBe(true);
  expect(sends).toHaveLength(1);
  expect(sends[0].meta?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: remixedId });
});

it('keeps the playable built-in template remix copy on disk when onSend fails so initialArtifact stays resolvable', async () => {
  const fetchCalls: { url: string; method: string }[] = [];
  const remixedId = 'remix-copy-keep-004';
  const localTemplate: GameCard = {
    id: 'lantern-hop',
    title: 'Lantern Hop',
    description: 'Hop across lanterns',
    genre: 'platformer',
    style: 'pixel',
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    cover: null,
    playUrl: '/api/games/lantern-hop/play/index.html',
    plays: 10,
    likes: 2,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Arrow keys',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push({ url, method });
    if (method === 'POST' && url.includes('/motion-api/games/lantern-hop/remix')) {
      return new Response(JSON.stringify({
        game: {
          ...localTemplate,
          id: remixedId,
          source: 'mine',
          status: 'draft',
          remixOf: 'lantern-hop',
          playUrl: `/api/games/${remixedId}/play/index.html`,
        },
        agentInstruction: `Remix game ${remixedId}`,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/motion-api/games')) {
      return new Response(JSON.stringify({ games: [localTemplate] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));

  const { sends } = renderForSubmit({
    agents: [
      { id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-out', models: [] },
      { id: 'claude', label: 'Claude', icon: 'claude', installed: true, auth: 'signed-in', models: [] },
    ],
    engine: 'codex',
    onSendResult: false,
    gameTemplateSeed: { id: 2, game: localTemplate },
  });
  await clickSend();

  expect(fetchCalls.some(call => call.method === 'POST' && call.url.includes('/motion-api/games/lantern-hop/remix'))).toBe(true);
  expect(fetchCalls.some(call => call.method === 'DELETE')).toBe(false);
  expect(sends).toHaveLength(1);
  expect(sends[0].meta?.initialArtifact).toMatchObject({ kind: 'game-project', projectId: remixedId });
});
