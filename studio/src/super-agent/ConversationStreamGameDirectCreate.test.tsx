// @vitest-environment happy-dom
// Leaderboard actions: Remix stages the reference template with an editable prompt and focuses the
// composer without auto-sending, while Create-original auto-sends once and clears stale attachments.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { ConversationStream } from './ConversationStream';

vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const flush = async () => {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/motion-api/games')) {
      return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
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

type SendMeta = { hiddenInstructions?: string; contextTags?: { label: string }[]; overrideAttachments?: SuperAgentResourceAttachment[] };
type SendPayload = { text: string; meta?: SendMeta };

type Harness = {
  sends: SendPayload[];
  attachmentChanges: SuperAgentResourceAttachment[][];
  releaseSend: () => void;
};

function renderStream(attachments: SuperAgentResourceAttachment[] = [], sidebarOpen = false): Harness {
  const sends: SendPayload[] = [];
  const attachmentChanges: SuperAgentResourceAttachment[][] = [];
  let resolveSend: ((value: boolean) => void) | null = null;
  const harness: Harness = {
    sends,
    attachmentChanges,
    releaseSend: () => resolveSend?.(true),
  };
  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <ConversationStream
          active
          chat={null}
          requestedMode="game"
          isGameStudioRoute
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={sidebarOpen}
          viewerOpen={false}
          counts={null}
          attachments={attachments}
          agents={[{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['medium'] }] }]}
          selection={{ engine: 'codex', model: 'gpt-5', reasoning: 'medium' }}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={(text, meta) => new Promise<boolean>(resolve => {
            // The pending promise keeps the first submit in flight so a second pick can be checked mid-flight.
            sends.push({ text, meta });
            resolveSend = resolve;
          })}
          onStop={vi.fn()}
          onApprove={vi.fn()}
          onAttachmentsChange={next => attachmentChanges.push(next)}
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
  return harness;
}

async function openLeaderboards() {
  const tab = container!.querySelector<HTMLButtonElement>('[role="tab"][data-tab-id="leaderboards"]');
  expect(tab).toBeTruthy();
  await act(async () => { tab!.click(); });
  await flush();
}

const boardAction = (board: 'market_trends' | 'opportunities') =>
  container!.querySelector<HTMLButtonElement>(`[data-board="${board}"] .om-game-board-action`);

it('uses the composer model picker on the Game Studio landing and keeps a way to reopen the sidebar', async () => {
  renderStream([], true);
  await flush();
  expect(container!.querySelector('.om-sa-stream-head')).toBeNull();
  expect(container!.querySelector('.om-sa-composer .om-sa-model-trigger')).toBeTruthy();

  renderStream();
  await flush();
  expect(container!.querySelector('.om-sa-stream-head [aria-label="Open sidebar"]')).toBeTruthy();
});

it('stages a leaderboard Remix pick as a reference template with an editable prompt and focuses the composer without auto-sending', async () => {
  const harness = renderStream();
  await flush();
  await openLeaderboards();

  const remix = boardAction('market_trends');
  expect(remix?.getAttribute('data-action')).toBe('remix');
  await act(async () => {
    remix!.click();
  });
  await flush();

  // Clicking Remix must not auto-send; user confirms or edits before sending.
  expect(harness.sends).toHaveLength(0);
  const remixChip = container!.querySelector('.om-sa-composer-chips .om-sa-game-remix-chip');
  expect(remixChip).toBeTruthy();
  const editor = container!.querySelector<HTMLElement>('.om-sa-composer [contenteditable="true"]');
  expect(editor?.textContent?.trim()).toMatch(/^Make a game based on .+\.$/);
  expect(document.activeElement === editor || Boolean(editor?.contains(document.activeElement))).toBe(true);

  const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn');
  expect(sendBtn?.disabled).toBe(false);
  await act(async () => {
    sendBtn!.click();
  });
  await flush();

  expect(harness.sends).toHaveLength(1);
  expect(harness.sends[0].text).toMatch(/^Make a game based on .+\.$/);
  const remixLabels = harness.sends[0].meta?.contextTags?.map(tag => tag.label) ?? [];
  const remixLabel = remixLabels.find(label => label.startsWith('Remix · '));
  expect(remixLabel).toBeTruthy();
  expect(harness.sends[0].meta?.hiddenInstructions).toContain(`Template: ${remixLabel!.slice('Remix · '.length)}`);

  await act(async () => { harness.releaseSend(); });
  await flush();
});

it('auto-sends a leaderboard Create-original pick exactly once while clearing prior game attachments and the template', async () => {
  const staleGame: SuperAgentResourceAttachment = { kind: 'game-project', id: 'g-prior', title: 'Prior Game' };
  const harness = renderStream([staleGame]);
  await flush();
  await openLeaderboards();

  const oppTab = container!.querySelector<HTMLButtonElement>('[data-view-tab="opportunities"]');
  expect(oppTab).toBeTruthy();
  await act(async () => { oppTab!.click(); });
  await flush();

  const createOriginal = boardAction('opportunities');
  expect(createOriginal?.getAttribute('title')).toMatch(/^Create a game: /);
  await act(async () => { createOriginal!.click(); });
  await flush();

  expect(harness.sends).toHaveLength(1);
  expect(harness.sends[0].text.length).toBeGreaterThan(0);
  expect(harness.sends[0].meta?.contextTags?.map(tag => tag.label).some(label => label.startsWith('Remix · ')) ?? false).toBe(false);
  expect(harness.sends[0].meta?.hiddenInstructions ?? '').not.toContain('Template: ');
  // The stale game attachment is cleared before the turn is composed.
  expect(harness.attachmentChanges.length).toBeGreaterThan(0);
  expect(harness.attachmentChanges[0].some(attachment => attachment.kind === 'game-project')).toBe(false);
  expect(harness.attachmentChanges.every(next => next.every(attachment => attachment.kind !== 'game-project'))).toBe(true);

  await act(async () => { harness.releaseSend(); });
  await flush();
});
