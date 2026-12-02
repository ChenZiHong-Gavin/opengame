// @vitest-environment happy-dom
// Direct creation from the game leaderboards: a Remix or Create-original pick fills the composer and
// auto-sends exactly once, with the picked template or genre applied and stale game attachments cleared.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { ConversationStream } from './ConversationStream';

vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));

type SendPayload = { text: string; hiddenInstructions?: string; contextTags?: { label: string }[] };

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

function renderStream(attachments: SuperAgentResourceAttachment[] = []): Harness {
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
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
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
  const tab = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')]
    .find(node => node.textContent?.includes('Leaderboards'));
  expect(tab).toBeTruthy();
  await act(async () => { tab!.click(); });
  await flush();
}

const boardAction = (board: 'market_trends' | 'opportunities') =>
  container!.querySelector<HTMLButtonElement>(`[data-board="${board}"] .om-game-board-action`);

it('auto-sends a leaderboard Remix pick exactly once with the picked template attached and a rapid second pick ignored', async () => {
  const harness = renderStream();
  await flush();
  await openLeaderboards();

  const remix = boardAction('market_trends');
  expect(remix?.getAttribute('data-action')).toBe('remix');
  // A rapid double pick still queues exactly one direct-creation turn.
  await act(async () => {
    remix!.click();
    remix!.click();
  });
  await flush();

  expect(harness.sends).toHaveLength(1);
  expect(harness.sends[0].text).toMatch(/^Make a game based on .+\.$/);
  const remixLabels = harness.sends[0].meta?.contextTags?.map(tag => tag.label) ?? [];
  const remixLabel = remixLabels.find(label => label.startsWith('Remix · '));
  expect(remixLabel).toBeTruthy();
  // The picked template is attached and described in the turn instructions.
  expect(harness.sends[0].meta?.hiddenInstructions).toContain(`Template: ${remixLabel!.slice('Remix · '.length)}`);

  // The submit is still pending here; the release only settles the in-flight turn.
  await act(async () => { harness.releaseSend(); });
  await flush();
});

it('auto-sends a leaderboard Create-original pick exactly once while clearing prior game attachments and the template', async () => {
  const staleGame: SuperAgentResourceAttachment = { kind: 'game-project', id: 'g-prior', title: 'Prior Game' };
  const harness = renderStream([staleGame]);
  await flush();
  await openLeaderboards();

  const createOriginal = boardAction('opportunities');
  expect(createOriginal?.getAttribute('title')).toMatch(/^Create original: /);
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
