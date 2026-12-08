// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { bundledGames, communityGames } from '../motion/game/gameCatalog';
import { ArtifactDeliverableCard } from './ArtifactDeliverableCard';
import { SupportingAssetsSection } from './SupportingAssetsSection';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublish/gamePublishStore';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 10));
  });
}

afterEach(() => {
  resetGamePublishStore();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function renderCard(artifact: SuperAgentArtifact, handlers: Partial<Parameters<typeof ArtifactDeliverableCard>[0]> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onOpenArtifactId = handlers.onOpenArtifactId ?? vi.fn();
  const onCopyText = handlers.onCopyText ?? vi.fn();
  const onNotify = handlers.onNotify ?? vi.fn();
  const onOpenInDesignStudio = handlers.onOpenInDesignStudio ?? vi.fn();
  const onOpenInMotionStudio = handlers.onOpenInMotionStudio ?? vi.fn();
  const onOpenInAssets = handlers.onOpenInAssets ?? vi.fn();
  const onOpenInBrandKit = handlers.onOpenInBrandKit ?? vi.fn();

  act(() => {
    root.render(
      <I18nProvider>
        <ArtifactDeliverableCard
          artifact={artifact}
          previewGallery={handlers.previewGallery}
          chatId={handlers.chatId}
          layout={handlers.layout}
          isActiveInViewer={handlers.isActiveInViewer}
          onOpenArtifactId={onOpenArtifactId}
          onCopyText={onCopyText}
          onNotify={onNotify}
          onOpenInDesignStudio={onOpenInDesignStudio}
          onOpenInMotionStudio={onOpenInMotionStudio}
          onOpenInAssets={onOpenInAssets}
          onOpenInBrandKit={onOpenInBrandKit}
        />
      </I18nProvider>,
    );
  });

  return {
    container,
    root,
    onOpenArtifactId,
    onCopyText,
    onNotify,
    onOpenInDesignStudio,
    onOpenInMotionStudio,
    onOpenInAssets,
    onOpenInBrandKit,
  };
}

describe('ArtifactDeliverableCard', () => {
  it('renders Play, Cloud deploy, and Export ZIP for game-project without eager account fetches', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="voxel-musou.zip"',
        },
      }),
    );
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-game-zip');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const gameArtifact: SuperAgentArtifact = {
      id: 'game:g-42',
      kind: 'game-project',
      title: 'Voxel Musou',
      subtitle: '3D Action',
      projectId: 'g-42',
      url: '/motion-api/games/g-42/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container, onOpenArtifactId, onNotify, root } = renderCard(gameArtifact);
    await flush();

    // Lazy WebPublishPopover must not fire background account/status fetches on card mount
    expect(fetchSpy).not.toHaveBeenCalled();

    const text = container.querySelector('.om-sa-deliverable-actions')?.textContent ?? '';
    expect(text).toContain('Play');
    expect(text).toContain('Publish');
    expect(text).toContain('Share');
    expect(text).toContain('Export ZIP');

    // Primary Play button opens the artifact in the viewer
    const playBtn = container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => playBtn.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('game:g-42');

    // Export ZIP hits /motion-api/games/g-42/export and notifies user
    const exportBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')].find(b =>
      b.textContent?.includes('Export ZIP'),
    )!;
    await act(async () => exportBtn.click());
    await flush();
    expect(fetchSpy).toHaveBeenCalledWith('/motion-api/games/g-42/export');
    expect(createUrlSpy).toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith('Exported voxel-musou.zip', 'info');

    act(() => root.unmount());
  });

  it('provides tailored share/export actions across design, motion, asset, brand-kit, and web artifacts', async () => {
    const cases: { artifact: SuperAgentArtifact; expected: string[] }[] = [
      {
        artifact: {
          id: 'design:d-1',
          kind: 'design-project',
          title: 'Launch Deck',
          scenario: 'deck',
          projectId: 'd-1',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Open editor', 'Share', 'Export'],
      },
      {
        artifact: {
          id: 'motion:m-1',
          kind: 'motion-project',
          title: 'Product Reel',
          projectId: 'm-1',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Open editor', 'Share'],
      },
      {
        artifact: {
          id: 'export:e-1',
          kind: 'motion-export',
          title: 'Product Reel.mp4',
          downloadUrl: '/api/exports/e-1/file',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Play', 'Download'],
      },
      {
        artifact: {
          id: 'asset:a-1',
          kind: 'asset-image',
          title: 'Hero Poster',
          assetId: 'a-1',
          versionId: 'v-1',
          url: '/motion-api/assets/a-1/versions/v-1/media',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Preview', 'Download', 'Open in Assets'],
      },
      {
        artifact: {
          id: 'brand:b-1',
          kind: 'brand-kit',
          title: 'OpenDesign Brand',
          kitId: 'b-1',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Preview', 'Export ZIP', 'Open in Brand Kit'],
      },
      {
        artifact: {
          id: 'web:w-1',
          kind: 'web',
          title: 'OpenDesign Docs',
          url: 'https://open-design.app/docs',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Preview', 'Copy link', 'Open in browser'],
      },
    ];

    for (const item of cases) {
      const { container, root } = renderCard(item.artifact);
      await flush();
      const actionText = container.querySelector('.om-sa-deliverable-actions')?.textContent ?? '';
      for (const label of item.expected) {
        expect(actionText).toContain(label);
      }
      if (item.artifact.kind === 'design-project') {
        expect(actionText).not.toContain('Edit in Studio');
      }
      if (item.artifact.kind === 'motion-project') {
        expect(actionText).not.toContain('Export video');
      }
      act(() => root.unmount());
      container.remove();
    }
  });

  it('labels an open Motion project as editable and shows the active action without an icon', () => {
    const project: SuperAgentArtifact = {
      id: 'motion:reel', kind: 'motion-project', title: 'Product Reel', projectId: 'reel',
      createdAt: 1, updatedAt: 2,
    };
    const { container, root } = renderCard(project, { isActiveInViewer: true });
    const action = container.querySelector('.om-sa-deliverable-btn[data-primary]');
    expect(container.textContent).toContain('Editable project');
    expect(action?.textContent).toBe('Editable project open');
    expect(action?.hasAttribute('data-viewer-active')).toBe(true);
    expect(action?.querySelector('svg')).toBeNull();
    act(() => root.unmount());
    container.remove();
  });

  it('strips internal routing prefixes from model subtitles, frames portrait covers, and reflects active Viewer state', async () => {
    let allowManualError = false;
    const imgErrorSpy = vi.spyOn(HTMLImageElement.prototype, 'dispatchEvent').mockImplementation(function (this: HTMLImageElement, ev: Event) {
      if (ev.type === 'error' && !allowManualError) return false;
      return EventTarget.prototype.dispatchEvent.call(this, ev);
    });
    const portraitGame: SuperAgentArtifact = {
      id: 'game:fruit-stack',
      kind: 'game-project',
      title: '叠叠果摊',
      subtitle: 'casual · Playable ad',
      playableAd: true,
      scenario: 'portrait',
      projectId: 'fruit-stack',
      url: '/motion-api/games/fruit-stack/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container, root } = renderCard(portraitGame, { layout: 'hero', isActiveInViewer: true });

    const card = container.querySelector('.om-sa-deliverable-card')!;
    expect(card.getAttribute('data-layout')).toBe('hero');
    expect(card.getAttribute('data-has-stage')).toBe('true');
    expect(card.getAttribute('data-portrait-cover')).toBe('true');
    expect(card.getAttribute('data-viewer-active')).toBe('true');
    expect(card.querySelector('.om-sa-deliverable-stage')?.getAttribute('data-stage-mode')).toBe('portrait-frame');
    expect(card.querySelector('.om-sa-deliverable-stage-phone')).toBeTruthy();
    expect(card.querySelector('.om-sa-deliverable-stage-play')).toBeNull();
    expect(card.querySelector('.om-sa-deliverable-open-cue')).toBeNull();
    expect(card.textContent).toContain('Portrait 9:16');
    expect(card.querySelector('.om-sa-deliverable-btn[data-primary]')?.textContent).toContain('Playing in Viewer');

    act(() => root.unmount());
    container.remove();

    // Built-in remix cover (cover.webp) renders full-bleed stage and omits "HTML Game" jargon when genre exists
    const remixGame: SuperAgentArtifact = {
      id: 'game:mahjong-3d',
      kind: 'game-project',
      title: '3D 物理麻将',
      subtitle: 'casual · Game Studio',
      playableAd: false,
      scenario: 'portrait',
      projectId: 'mahjong-3d',
      previewUrl: '/motion-api/games/mahjong-3d/play/cover.webp',
      url: '/motion-api/games/mahjong-3d/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const remixRender = renderCard(remixGame, { layout: 'hero', isActiveInViewer: false });
    const remixCard = remixRender.container.querySelector('.om-sa-deliverable-card')!;
    expect(remixCard.getAttribute('data-has-stage')).toBe('true');
    expect(remixCard.querySelector('.om-sa-deliverable-stage')?.getAttribute('data-stage-mode')).toBe('full-bleed');
    expect(remixCard.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-img')?.src).toContain('/play/cover.webp');
    expect(remixCard.querySelector('.om-sa-deliverable-stage-play')).toBeTruthy();
    expect(remixCard.textContent).toContain('Casual');
    expect(remixCard.textContent).toContain('Portrait 9:16');
    expect(remixCard.textContent).not.toContain('HTML Game');
    act(() => remixRender.root.unmount());
    remixRender.container.remove();

    // Legacy remix artifact without previewUrl falls back from assets/cover.png to cover.webp on image error
    const legacyRemix: SuperAgentArtifact = {
      id: 'game:legacy-remix',
      kind: 'game-project',
      title: '3D 物理麻将',
      subtitle: 'casual · Game Studio',
      scenario: 'portrait',
      projectId: 'legacy-remix',
      url: '/motion-api/games/legacy-remix/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const legacyRender = renderCard(legacyRemix, { layout: 'hero' });
    const firstImg = legacyRender.container.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-phone-img')!;
    expect(firstImg.src).toContain('/play/assets/cover.png');
    await act(async () => {
      allowManualError = true;
      firstImg.dispatchEvent(new Event('error'));
      allowManualError = false;
    });
    const fallbackImg = legacyRender.container.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-img');
    expect(fallbackImg?.src).toContain('/play/cover.webp');
    expect(legacyRender.container.querySelector('.om-sa-deliverable-stage')?.getAttribute('data-stage-mode')).toBe('full-bleed');
    act(() => legacyRender.root.unmount());
    legacyRender.container.remove();
    imgErrorSpy.mockRestore();

    const imageAsset: SuperAgentArtifact = {
      id: 'asset:img-1',
      kind: 'asset-image',
      title: '果摊晨市背景',
      subtitle: 'account:gpt-image-2',
      assetId: 'img-1',
      versionId: 'v-1',
      url: '/motion-api/assets/img-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const imgRender = renderCard(imageAsset);
    await flush();
    expect(imgRender.container.textContent).toContain('GPT Image 2');
    expect(imgRender.container.textContent).not.toContain('account:');
    act(() => imgRender.root.unmount());
    imgRender.container.remove();
  });

  it('plays supporting audio inline and previews supporting images in a lightbox without switching the Viewer', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'dispatchEvent').mockImplementation(function (this: HTMLImageElement, ev: Event) {
      if (ev.type === 'error') return false;
      return EventTarget.prototype.dispatchEvent.call(this, ev);
    });
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    });

    const onOpenArtifactId = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const audioArtifact: SuperAgentArtifact = {
      id: 'asset:bgm-1',
      kind: 'asset-audio',
      title: '果摊晨曲',
      subtitle: 'account:elevenlabs-music-v2',
      assetId: 'bgm-1',
      versionId: 'v-1',
      url: '/motion-api/assets/bgm-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const imgArtifact: SuperAgentArtifact = {
      id: 'asset:bg-1',
      kind: 'asset-image',
      title: '果摊晨市背景',
      subtitle: 'account:gpt-image-2',
      assetId: 'bg-1',
      versionId: 'v-1',
      url: '/motion-api/assets/bg-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={[audioArtifact, imgArtifact]}
            onOpenArtifactId={onOpenArtifactId}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    // Audio row shows compact BGM badge and cleaned model tooltip without raw account: prefix
    const audioMain = container.querySelector<HTMLButtonElement>('.om-sa-audio-row .om-sa-audio-main')!;
    expect(audioMain.title).toContain('Eleven Music v2');
    expect(container.textContent).not.toContain('account:');

    // Audio plays inline without invoking onOpenArtifactId
    await act(async () => audioMain.click());
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // The image card uses its cleaned model tooltip and opens the Viewer.
    const imgMain = container.querySelector<HTMLButtonElement>('.om-sa-visual-card[data-kind="asset-image"] .om-sa-visual-card-trigger')!;
    expect(imgMain.title).toContain('GPT Image 2');
    await act(async () => imgMain.click());
    await flush();
    expect(document.querySelector('.om-sa-lightbox-popup')).toBeNull();
    expect(onOpenArtifactId).toHaveBeenCalledExactlyOnceWith(imgArtifact.id);

    act(() => root.unmount());
    expect(pauseSpy).toHaveBeenCalled();
    container.remove();
  });

  it('opens and toggles the game publish wizard from the game deliverable card, and hides Publish on bundled templates', async () => {
    const gameArtifact: SuperAgentArtifact = {
      id: 'game:gold-jar',
      kind: 'game-project',
      title: 'Gold Jar',
      subtitle: 'casual · Playable ad',
      playableAd: true,
      scenario: 'portrait',
      projectId: 'gold-jar',
      entry: 'index.html',
      url: '/motion-api/games/gold-jar/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };

    const onOpenArtifactId = vi.fn();
    const { container, root } = renderCard(gameArtifact, {
      chatId: 'chat-game-1',
      layout: 'hero',
      isActiveInViewer: false,
      onOpenArtifactId,
    });
    await flush();

    const publishBtn = () => container.querySelector<HTMLButtonElement>('.om-sa-deliverable-publish-btn');
    expect(publishBtn()).toBeTruthy();
    expect(publishBtn()?.textContent).toContain('Publish');
    expect(publishBtn()?.getAttribute('aria-pressed')).toBe('false');
    expect(publishBtn()?.hasAttribute('data-active')).toBe(false);

    // Clicking Publish when viewer is closed opens the publish session and opens the game artifact in the viewer
    await act(async () => publishBtn()!.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('game:gold-jar');
    expect(gamePublishSessionFor('game:gold-jar')).toMatchObject({
      open: true,
      chatId: 'chat-game-1',
      gameId: 'gold-jar',
      gameTitle: 'Gold Jar',
      orientation: 'portrait',
      link: { targetId: 'gold-jar', filePath: 'index.html', title: 'Gold Jar' },
    });

    // When viewer is still closed (isActiveInViewer=false), clicking Publish keeps the session open and re-opens the viewer
    onOpenArtifactId.mockClear();
    await act(async () => publishBtn()!.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('game:gold-jar');
    expect(gamePublishSessionFor('game:gold-jar')?.open).toBe(true);

    // Once active in viewer with publish session open, button reflects active state and toggles the panel closed on click
    act(() => {
      root.render(
        <I18nProvider>
          <ArtifactDeliverableCard
            artifact={gameArtifact}
            chatId="chat-game-1"
            layout="hero"
            isActiveInViewer
            onOpenArtifactId={onOpenArtifactId}
          />
        </I18nProvider>,
      );
    });
    expect(publishBtn()?.getAttribute('aria-pressed')).toBe('true');
    expect(publishBtn()?.hasAttribute('data-active')).toBe(true);

    onOpenArtifactId.mockClear();
    await act(async () => publishBtn()!.click());
    expect(gamePublishSessionFor('game:gold-jar')?.open).toBe(false);
    expect(publishBtn()?.getAttribute('aria-pressed')).toBe('false');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // Closing or reopening externally via store keeps the card button synced
    await act(async () => gamePublishActions.reopen('game:gold-jar'));
    expect(publishBtn()?.getAttribute('aria-pressed')).toBe('true');

    act(() => root.unmount());
    container.remove();

    // Bundled template and community games are trial-only and must not expose Publish
    expect(bundledGames.length).toBeGreaterThan(0);
    const bundled = bundledGames[0]!;
    const templateRender = renderCard({
      id: `game:${bundled.id}`,
      kind: 'game-project',
      title: bundled.title,
      projectId: bundled.id,
      url: `/motion-api/games/${bundled.id}/play/index.html`,
      createdAt: 1,
      updatedAt: 2,
    }, { layout: 'hero' });
    expect(templateRender.container.querySelector('.om-sa-deliverable-publish-btn')).toBeNull();
    act(() => templateRender.root.unmount());
    templateRender.container.remove();

    expect(communityGames.length).toBeGreaterThan(0);
    const community = communityGames[0]!;
    const communityRender = renderCard({
      id: `game:${community.id}`,
      kind: 'game-project',
      title: community.title,
      projectId: community.id,
      url: community.playUrl,
      createdAt: 1,
      updatedAt: 2,
    }, { layout: 'hero' });
    expect(communityRender.container.querySelector('.om-sa-deliverable-publish-btn')).toBeNull();
    act(() => communityRender.root.unmount());
    communityRender.container.remove();
  });

  it('plays audio deliverable cards inline with exclusive playback and scrubber without opening the Viewer', async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { value: false, configurable: true });
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { value: true, configurable: true });
      this.dispatchEvent(new Event('pause'));
    });

    const onOpenArtifactId = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const bgmArtifact: SuperAgentArtifact = {
      id: 'asset:bgm-1',
      kind: 'asset-audio',
      title: 'Orbital Defense BGM',
      subtitle: 'account:elevenlabs-music-v2',
      assetId: 'bgm-1',
      versionId: 'v-1',
      url: '/motion-api/assets/bgm-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const sfxArtifact: SuperAgentArtifact = {
      id: 'asset:sfx-1',
      kind: 'asset-audio',
      title: 'Cannon Overload SFX',
      subtitle: 'account:elevenlabs-sound-v3',
      assetId: 'sfx-1',
      versionId: 'v-1',
      url: '/motion-api/assets/sfx-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <div>
            <ArtifactDeliverableCard artifact={bgmArtifact} onOpenArtifactId={onOpenArtifactId} onOpenInAssets={vi.fn()} />
            <ArtifactDeliverableCard artifact={sfxArtifact} onOpenArtifactId={onOpenArtifactId} onOpenInAssets={vi.fn()} />
          </div>
        </I18nProvider>,
      );
    });
    await flush();

    const cards = [...container.querySelectorAll<HTMLElement>('.om-sa-deliverable-card[data-kind="asset-audio"]')];
    expect(cards).toHaveLength(2);
    // Inline audio cards omit the right-chevron drill-in cue
    expect(cards[0].querySelector('.om-sa-deliverable-open-cue')).toBeNull();
    expect(cards[1].querySelector('.om-sa-deliverable-open-cue')).toBeNull();

    const firstPlayBtn = cards[0].querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => firstPlayBtn.click());
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(onOpenArtifactId).not.toHaveBeenCalled();
    expect(cards[0].getAttribute('data-playing')).toBe('true');
    expect(firstPlayBtn.textContent).toContain('Pause');
    expect(cards[0].querySelector('.om-sa-deliverable-audio-player')).toBeTruthy();
    expect(cards[0].querySelector('[data-odui-component="slider"]')).toBeTruthy();

    // Starting the second audio card pauses the first card exclusively
    const secondPlayBtn = cards[1].querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => secondPlayBtn.click());
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(pauseSpy).toHaveBeenCalled();
    expect(cards[0].getAttribute('data-playing')).toBeNull();
    expect(cards[1].getAttribute('data-playing')).toBe('true');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });

  it('previews image and video deliverable cards in a centered lightbox with zoom, gallery navigation, and Viewer escalation', async () => {
    let allowManualError = false;
    vi.spyOn(HTMLImageElement.prototype, 'dispatchEvent').mockImplementation(function (this: HTMLImageElement, ev: Event) {
      if (ev.type === 'error' && !allowManualError) return false;
      return EventTarget.prototype.dispatchEvent.call(this, ev);
    });
    const onOpenArtifactId = vi.fn();
    const imgArtifact: SuperAgentArtifact = {
      id: 'asset:img-1',
      kind: 'asset-image',
      title: 'Fleet Sprite Sheet',
      subtitle: 'account:gpt-image-2',
      assetId: 'img-1',
      versionId: 'v-1',
      url: '/motion-api/assets/img-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const videoArtifact: SuperAgentArtifact = {
      id: 'asset:vid-1',
      kind: 'asset-video',
      title: 'Launch Intro Clip',
      subtitle: 'account:kling-v2',
      assetId: 'vid-1',
      versionId: 'v-1',
      url: '/motion-api/assets/vid-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };

    const { container, root } = renderCard(imgArtifact, {
      previewGallery: [imgArtifact, videoArtifact],
      onOpenArtifactId,
    });
    await flush();

    // Image deliverable card omits drill-in chevron and opens lightbox instead of Viewer
    expect(container.querySelector('.om-sa-deliverable-open-cue')).toBeNull();
    const previewBtn = container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => previewBtn.click());
    await flush();

    expect(onOpenArtifactId).not.toHaveBeenCalled();
    const popup = document.querySelector<HTMLElement>('.om-sa-lightbox-popup')!;
    expect(popup).toBeTruthy();
    expect(popup.hasAttribute('data-feedback-modal')).toBe(true);
    expect(popup.querySelector('.om-sa-lightbox-image-frame')).toBeTruthy();
    const lightboxImg = popup.querySelector<HTMLImageElement>('.om-sa-lightbox-img')!;
    expect(lightboxImg.src).toContain('/motion-api/assets/img-1/versions/v-1/media');
    expect(popup.querySelector('.om-sa-lightbox-counter')?.textContent).toBe('1/2');

    // Zoom controls update readout and image transform
    const zoomInBtn = popup.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!;
    const resetZoomBtn = popup.querySelector<HTMLButtonElement>('.om-sa-lightbox-zoom-readout')!;
    expect(resetZoomBtn.textContent).toBe('100%');
    await act(async () => zoomInBtn.click());
    expect(resetZoomBtn.textContent).toBe('125%');
    await act(async () => resetZoomBtn.click());
    expect(resetZoomBtn.textContent).toBe('100%');

    // Failed image load shows recoverable error UI and Retry restores the image
    await act(async () => {
      allowManualError = true;
      lightboxImg.dispatchEvent(new Event('error'));
      allowManualError = false;
    });
    expect(popup.querySelector('.om-sa-lightbox-error')?.textContent).toContain('Could not load image preview');
    const retryBtn = popup.querySelector<HTMLButtonElement>('.om-sa-lightbox-error button')!;
    await act(async () => retryBtn.click());
    expect(popup.querySelector('.om-sa-lightbox-img')).toBeTruthy();

    // Next preview switches gallery item to the video clip inline inside the lightbox
    const nextBtn = popup.querySelector<HTMLButtonElement>('button[aria-label="Next preview"]')!;
    await act(async () => nextBtn.click());
    await flush();
    expect(popup.querySelector('.om-sa-lightbox-counter')?.textContent).toBe('2/2');
    expect(popup.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')?.getAttribute('src')).toContain('/motion-api/assets/vid-1/versions/v-1/media');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // Open in Viewer escalates the currently viewed gallery item to the right-hand Viewer
    const openViewerBtn = [...popup.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')].find(btn =>
      btn.textContent?.includes('Open in Viewer'),
    )!;
    await act(async () => openViewerBtn.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('asset:vid-1');

    act(() => root.unmount());
    container.remove();
  });

  it('preserves newly mounted video source when switching video to video or retrying a failed video in the lightbox', async () => {
    const onOpenArtifactId = vi.fn();
    const videoA: SuperAgentArtifact = {
      id: 'asset:vid-a',
      kind: 'asset-video',
      title: 'Clip A',
      assetId: 'vid-a',
      versionId: 'v-1',
      url: '/motion-api/assets/vid-a/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const videoB: SuperAgentArtifact = {
      id: 'asset:vid-b',
      kind: 'asset-video',
      title: 'Clip B',
      assetId: 'vid-b',
      versionId: 'v-1',
      url: '/motion-api/assets/vid-b/versions/v-1/media',
      createdAt: 3,
      updatedAt: 4,
    };

    const { container, root } = renderCard(videoA, {
      previewGallery: [videoA, videoB],
      onOpenArtifactId,
    });
    await flush();

    const playBtn = container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => playBtn.click());
    await flush();

    const popup = document.querySelector<HTMLElement>('.om-sa-lightbox-popup')!;
    const firstVideo = popup.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')!;
    expect(firstVideo.getAttribute('src')).toContain('/motion-api/assets/vid-a/versions/v-1/media');

    // Switch directly from video A to video B: old video releases without stripping the new video src
    const nextBtn = popup.querySelector<HTMLButtonElement>('button[aria-label="Next preview"]')!;
    await act(async () => nextBtn.click());
    await flush();

    const secondVideo = popup.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')!;
    expect(secondVideo).not.toBe(firstVideo);
    expect(secondVideo.getAttribute('src')).toContain('/motion-api/assets/vid-b/versions/v-1/media');

    // Trigger video load error and click Retry: retried video keeps its src intact
    await act(async () => {
      secondVideo.dispatchEvent(new Event('error'));
    });
    expect(popup.querySelector('.om-sa-lightbox-error')?.textContent).toContain('Could not load video preview');
    const retryBtn = popup.querySelector<HTMLButtonElement>('.om-sa-lightbox-error button')!;
    await act(async () => retryBtn.click());
    await flush();

    const retriedVideo = popup.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')!;
    expect(retriedVideo.getAttribute('src')).toContain('/motion-api/assets/vid-b/versions/v-1/media');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });

  it('renders a direct one-click Download card for exported design workspace-file artifacts with Unicode filenames', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'Content-Disposition': `attachment; filename="AI-0.pptx"; filename*=UTF-8''${encodeURIComponent('AI产品发布0.pptx')}`,
        },
      }),
    );
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-design-pptx');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const downloadUrl = '/motion-api/design/projects/d-1/exports/e-1?download=1';
    const exportArtifact: SuperAgentArtifact = {
      id: 'design-export:d-1:e-1',
      kind: 'workspace-file',
      title: 'AI产品发布0.pptx',
      subtitle: 'PPTX · 240 KB',
      projectId: 'd-1',
      filePath: 'AI产品发布0.pptx',
      downloadUrl,
      sizeBytes: 245760,
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      createdAt: 1,
      updatedAt: 2,
    };

    const { container, onOpenArtifactId, onNotify, root } = renderCard(exportArtifact);
    await flush();

    expect(container.textContent).toContain('PPTX');
    expect(container.textContent).toContain('AI产品发布0.pptx');
    expect(container.querySelector('.om-sa-deliverable-open-cue')).toBeNull();

    const downloadButtons = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')].filter(b =>
      b.textContent?.includes('Download'),
    );
    expect(downloadButtons).toHaveLength(1);

    await act(async () => downloadButtons[0].click());
    await flush();

    expect(fetchSpy).toHaveBeenCalledWith(downloadUrl);
    expect(createUrlSpy).toHaveBeenCalled();
    expect(onOpenArtifactId).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith('Downloaded AI产品发布0.pptx', 'info');

    act(() => root.unmount());
    container.remove();
  });
});
