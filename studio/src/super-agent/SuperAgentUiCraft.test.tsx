// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { Dialog } from '@base-ui/react/dialog';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact, SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider, translate } from '../i18n/I18n';
import { ComposerMentionMenu } from './ComposerMentionMenu';
import { selectPrimaryDeliverableArtifact } from './ConversationStream';
import { ExecutionTimeline, formatConsumerChatError } from './ExecutionTimeline';
import { MediaPreviewLightbox } from './MediaPreviewLightbox';
import { SupportingAssetLightbox } from './SupportingAssetsSection';

vi.mock('../motion/gatewayClient', () => ({
  gatewayRequest: vi.fn(async () => ({ state: 'signed-out', consoleUrl: '' })),
}));

vi.mock('./superAgentClient', async () => {
  const actual = await vi.importActual<typeof import('./superAgentClient')>('./superAgentClient');
  return {
    ...actual,
    fetchSuperAgentWorkspaceFiles: vi.fn(async () => []),
    fetchWorkspaceResources: vi.fn(async () => ({
      items: [],
      counts: { assets: 0, designProjects: 0, motionProjects: 0, brandKits: 0, templates: 0, skills: 0, total: 0 },
    })),
  };
});

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 10));
  });

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function mount(element: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
}

function makeArtifact(overrides: Partial<SuperAgentArtifact> & Pick<SuperAgentArtifact, 'id' | 'kind' | 'title'>): SuperAgentArtifact {
  return {
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('MediaPreviewLightbox and SupportingAssetLightbox', () => {
  const firstImage = makeArtifact({
    id: 'asset:img-1:v1',
    kind: 'asset-image',
    title: 'Neon City Hero',
    subtitle: 'account:gpt-image-2',
    assetId: 'img-1',
    versionId: 'v1',
    url: '/motion-api/assets/img-1/versions/v1/file',
  });
  const secondImage = makeArtifact({
    id: 'asset:img-2:v1',
    kind: 'asset-image',
    title: 'Arcade Boss Concept',
    subtitle: 'account:gpt-image-2',
    assetId: 'img-2',
    versionId: 'v1',
    url: '/motion-api/assets/img-2/versions/v1/file',
  });

  it('renders the lightbox backdrop inside a nested Dialog.Root, avoids initial focus flash, and omits duplicate counter text', async () => {
    const triggerButton = document.createElement('button');
    triggerButton.textContent = 'Open preview';
    document.body.appendChild(triggerButton);
    triggerButton.focus();

    mount(
      <I18nProvider initialLocale="en">
        <Dialog.Root open={false}>
          <MediaPreviewLightbox
            open
            onOpenChange={vi.fn()}
            artifact={firstImage}
            gallery={[firstImage, secondImage]}
            formatSubtitle={() => 'GPT Image 2'}
            resolveDownloadUrl={item => item.url}
            onDownload={vi.fn()}
            onOpenArtifactId={vi.fn()}
          />
        </Dialog.Root>
      </I18nProvider>,
    );
    await flush();

    // forceRender ensures the backdrop mounts even inside WorkspaceFrame's outer Dialog.Root.
    const backdrop = document.querySelector('.om-sa-lightbox-backdrop');
    expect(backdrop).toBeTruthy();

    // initialFocus={false} prevents focus flashing onto the left-arrow or close button on open.
    const popup = document.querySelector('.om-sa-lightbox-popup')!;
    expect(popup).toBeTruthy();
    expect(popup.contains(document.activeElement)).toBe(false);

    // Counter appears once in the top-right navigation control and is not duplicated in the subtitle.
    const counter = document.querySelector('.om-sa-lightbox-counter');
    expect(counter?.textContent?.trim()).toBe('1/2');
    const subtitle = document.querySelector('.om-sa-lightbox-sub');
    expect(subtitle?.textContent?.trim()).toBe('GPT Image 2');
    expect(subtitle?.textContent).not.toContain('1 / 2');
    expect(subtitle?.textContent).not.toContain('1/2');

    // Keyboard gallery navigation still works immediately while initialFocus={false}.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.querySelector('.om-sa-lightbox-counter')?.textContent?.trim()).toBe('2/2');
    expect(document.querySelector('.om-sa-lightbox-heading')?.textContent?.trim()).toBe('Arcade Boss Concept');
  });

  it('renders SupportingAssetLightbox backdrop inside a nested Dialog.Root', async () => {
    mount(
      <I18nProvider initialLocale="zh-CN">
        <Dialog.Root open={false}>
          <SupportingAssetLightbox
            artifact={firstImage}
            siblings={[firstImage, secondImage]}
            onSelectSibling={vi.fn()}
            onClose={vi.fn()}
            onOpenArtifactId={vi.fn()}
          />
        </Dialog.Root>
      </I18nProvider>,
    );
    await flush();

    expect(document.querySelector('.om-sa-lightbox-backdrop')).toBeTruthy();
    expect(document.querySelector('.om-sa-lightbox-popup')).toBeTruthy();
    expect(document.querySelector('.om-sa-lightbox-counter')?.textContent?.trim()).toBe('1 / 2');
  });
});

describe('selectPrimaryDeliverableArtifact', () => {
  it('prioritizes game, design, and motion projects over trailing supporting media assets', () => {
    const game = makeArtifact({ id: 'game:g1', kind: 'game-project', title: 'Star Drifter', projectId: 'g1' });
    const coverImg = makeArtifact({ id: 'asset:img-1', kind: 'asset-image', title: 'Cover Art', assetId: 'img-1' });
    const bgm = makeArtifact({ id: 'asset:aud-1', kind: 'asset-audio', title: 'Boss Theme', assetId: 'aud-1' });
    const readme = makeArtifact({ id: 'file:README.md', kind: 'workspace-file', title: 'README.md', filePath: 'README.md' });

    expect(selectPrimaryDeliverableArtifact([game, coverImg, bgm, readme])).toEqual(game);

    const design = makeArtifact({ id: 'design:d1', kind: 'design-project', title: 'Launch Deck', projectId: 'd1' });
    const motion = makeArtifact({ id: 'motion:m1', kind: 'motion-project', title: 'Teaser Reel', projectId: 'm1' });
    const video = makeArtifact({ id: 'asset:vid-1', kind: 'asset-video', title: 'Hero Clip', assetId: 'vid-1' });

    expect(selectPrimaryDeliverableArtifact([design, video])).toEqual(design);
    expect(selectPrimaryDeliverableArtifact([game, motion, coverImg])).toEqual(motion);
  });

  it('falls back to supporting media when no primary project deliverable exists and skips files, web, and catalogs', () => {
    const file = makeArtifact({ id: 'file:a.ts', kind: 'workspace-file', title: 'a.ts', filePath: 'a.ts' });
    const web = makeArtifact({ id: 'web:docs', kind: 'web', title: 'Docs', url: 'https://example.com' });
    const catalog = makeArtifact({ id: 'catalog:1', kind: 'model-catalog', title: 'Free 3D models' });
    const image = makeArtifact({ id: 'asset:img-1', kind: 'asset-image', title: 'Key Visual', assetId: 'img-1' });

    expect(selectPrimaryDeliverableArtifact([file, image, web, catalog])).toEqual(image);
    expect(selectPrimaryDeliverableArtifact([file, web, catalog])).toBeUndefined();
  });
});

describe('ComposerMentionMenu command localization', () => {
  it('localizes Commands, Compact, and command descriptions in zh-CN while preserving English in en', async () => {
    const anchor = document.createElement('div');
    document.body.appendChild(anchor);
    const anchorRef = { current: anchor };

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ComposerMentionMenu
          open
          source="slash"
          anchorRef={anchorRef}
          query=""
          selected={[]}
          onQueryChange={vi.fn()}
          onSelectItem={vi.fn()}
          onUploadFiles={vi.fn()}
          onUploadFolder={vi.fn()}
          onRunCommand={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();

    const zhMenu = document.querySelector('.om-sa-mention-menu')!;
    expect(zhMenu).toBeTruthy();
    expect(zhMenu.textContent).toContain('命令');
    expect(zhMenu.textContent).toContain('压缩上下文');
    expect(zhMenu.textContent).toContain('压缩较早的对话历史');
    expect(zhMenu.textContent).toContain('导出');
    expect(zhMenu.textContent).toContain('将当前会话日志打包为 ZIP 下载');
    expect(zhMenu.textContent).toContain('反馈');
    expect(zhMenu.textContent).toContain('记录对本次会话的反馈意见');
    expect(zhMenu.textContent).not.toContain('Commands');
    expect(zhMenu.textContent).not.toContain('Compact');

    await act(async () => {
      root!.render(
        <I18nProvider key="en" initialLocale="en">
          <ComposerMentionMenu
            open
            source="slash"
            anchorRef={anchorRef}
            query=""
            selected={[]}
            onQueryChange={vi.fn()}
            onSelectItem={vi.fn()}
            onUploadFiles={vi.fn()}
            onUploadFolder={vi.fn()}
            onRunCommand={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const enMenu = document.querySelector('.om-sa-mention-menu')!;
    expect(enMenu.textContent).toContain('Commands');
    expect(enMenu.textContent).toContain('Compact');
    expect(enMenu.textContent).toContain('Compact older conversation history');
  });
});

describe('formatConsumerChatError and interrupted session error banner', () => {
  it('localizes known interrupted-session errors in zh-CN, preserves en, and passes custom errors through untouched', async () => {
    const interruptedError = 'Agent session was interrupted. Send a message to continue.';
    const turnInterruptedError = 'Agent interrupted the turn before finishing. Click Continue to resume.';
    const serverRestartError = 'Server restarted while the Agent was running. Click Continue to resume from where it left off.';
    const customError = 'Custom provider failure: HTTP 502 upstream gateway timeout';

    const tZh = (msg: string, values?: Record<string, string | number>) => translate('zh-CN', msg, values);
    const tEn = (msg: string, values?: Record<string, string | number>) => translate('en', msg, values);

    expect(formatConsumerChatError(interruptedError, tZh).summary).toBe('Agent 会话已中断，发送消息即可继续。');
    expect(formatConsumerChatError(interruptedError, tEn).summary).toBe(interruptedError);

    expect(formatConsumerChatError(turnInterruptedError, tZh).summary).toBe('Agent 在完成前中断了本轮回复，点击「继续」即可恢复。');
    expect(formatConsumerChatError(turnInterruptedError, tEn).summary).toBe(turnInterruptedError);

    expect(formatConsumerChatError(serverRestartError, tZh).summary).toBe('Agent 运行期间服务已重启，点击「继续」即可从中断处恢复。');
    expect(formatConsumerChatError(serverRestartError, tEn).summary).toBe(serverRestartError);

    expect(formatConsumerChatError(customError, tZh).summary).toBe(customError);
    expect(formatConsumerChatError(customError, tEn).summary).toBe(customError);

    const now = Date.now();
    const interruptedChat: SuperAgentChat = {
      id: 'chat-interrupted',
      title: 'Interrupted task',
      engine: 'codex',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'failed',
      error: interruptedError,
      createdAt: now,
      updatedAt: now,
      messages: [{ id: 'u1', role: 'user', text: 'Build a puzzle game', createdAt: now }],
      artifacts: [],
      approvals: [],
    };

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={interruptedChat}
          busy={false}
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
          onContinue={vi.fn()}
        />
      </I18nProvider>,
    );
    await flush();

    const errorCard = document.querySelector('.om-sa-error-card')!;
    expect(errorCard).toBeTruthy();
    expect(errorCard.textContent).toContain('会话已暂停');
    expect(errorCard.textContent).toContain('Agent 会话已中断，发送消息即可继续。');
    expect(errorCard.textContent).not.toContain('Agent session was interrupted');
  });
});
