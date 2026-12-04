// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact, SuperAgentLiveMediaJob } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import {
  LiveMediaShelf,
  SupportingAssetsSection,
  clampSupportingVisualRatio,
  formatSupportingAudioClock,
} from './SupportingAssetsSection';

const mockUseModelThumbnail = vi.fn((_src?: string, _enabled?: boolean) => ({
  thumbnailUrl: null as string | null,
  loading: false,
}));

vi.mock('../motion/ModelAssetPreview', () => ({
  ModelAssetPreview: ({ src, title, animation }: { src: string; title: string; animation?: string }) => (
    <div data-testid="mock-model-preview" data-model-src={src} data-model-title={title} data-animation={animation ?? ''} />
  ),
}));

vi.mock('../motion/modelThumbnail', () => ({
  useModelThumbnail: (src?: string, enabled?: boolean) => mockUseModelThumbnail(src, enabled),
}));

vi.mock('../components/ui/VideoFrameThumbnail', () => ({
  VideoFrameThumbnail: ({ src }: { src: string }) => <div data-testid="mock-video-thumb" data-src={src} />,
}));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('SupportingAssetsSection helpers', () => {
  it('clamps visual aspect ratios to [2/3, 16/9] and uses contain for extreme strips, transparent PNGs, and 3D', () => {
    const portrait = clampSupportingVisualRatio(1080, 1920, 'asset-image');
    expect(portrait.ratio).toBeCloseTo(2 / 3, 4);
    expect(portrait.fit).toBe('cover');

    const landscape = clampSupportingVisualRatio(1920, 1080, 'asset-image');
    expect(landscape.ratio).toBeCloseTo(16 / 9, 4);
    expect(landscape.fit).toBe('cover');

    const strip = clampSupportingVisualRatio(2000, 400, 'asset-image');
    expect(strip.ratio).toBeCloseTo(16 / 9, 4);
    expect(strip.fit).toBe('contain');

    const cutout = clampSupportingVisualRatio(1024, 1024, 'asset-image', true);
    expect(cutout.ratio).toBe(1);
    expect(cutout.fit).toBe('contain');

    const model = clampSupportingVisualRatio(1920, 1080, 'asset-3d');
    expect(model.ratio).toBe(1);
    expect(model.fit).toBe('contain');
  });

  it('formats sub-second SFX durations cleanly instead of 0:00', () => {
    expect(formatSupportingAudioClock(0.48, true)).toBe('0.5s');
    expect(formatSupportingAudioClock(0.12, true)).toBe('0.1s');
    expect(formatSupportingAudioClock(24, false)).toBe('0:24');
    expect(formatSupportingAudioClock(2, false)).toBe('0:02');
  });
});

describe('SupportingAssetsSection component', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
    mockUseModelThumbnail.mockReset().mockReturnValue({ thumbnailUrl: null, loading: false });
    vi.restoreAllMocks();
  });

  it('renders horizontal visual rail with unified modality badges, live 3D snapshot, sub-second SFX reset, and centered Lightboxes', async () => {
    mockUseModelThumbnail.mockReturnValue({
      thumbnailUrl: 'data:image/png;base64,fake3drender',
      loading: false,
    });
    const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const pauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    });

    const onOpenArtifactId = vi.fn();
    const assets: SuperAgentArtifact[] = [
      {
        id: 'asset:img-cover:v1',
        kind: 'asset-image',
        title: 'Pond Cover',
        subtitle: 'account:gpt-image-2',
        assetId: 'img-cover',
        versionId: 'v1',
        url: '/motion-api/assets/img-cover/versions/v1/file',
        width: 1024,
        height: 1536,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'asset:img-duck:v1',
        kind: 'asset-image',
        title: 'Duck Concept',
        subtitle: 'account:gpt-image-2',
        assetId: 'img-duck',
        versionId: 'v1',
        url: '/motion-api/assets/img-duck/versions/v1/file',
        width: 1024,
        height: 1024,
        transparent: true,
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'asset:glb-duck:v1',
        kind: 'asset-3d',
        title: 'Yellow Duck 3D',
        subtitle: 'script:opendesign-3d',
        assetId: 'glb-duck',
        versionId: 'v1',
        url: '/motion-api/assets/glb-duck/versions/v1/file',
        previewUrl: '/motion-api/assets/img-duck/versions/v1/file',
        sizeBytes: 1_500_000,
        animationCount: 2,
        triangleCount: 18_400,
        createdAt: 3,
        updatedAt: 3,
      },
      {
        id: 'asset:sfx-coin:v1',
        kind: 'asset-audio',
        title: 'Coin Ding',
        subtitle: 'account:elevenlabs-sound-v3',
        assetId: 'sfx-coin',
        versionId: 'v1',
        url: '/motion-api/assets/sfx-coin/versions/v1/file',
        durationSec: 0.48,
        audioKind: 'sfx',
        waveform: [12, 85, 64, 30, 18, 10],
        createdAt: 4,
        updatedAt: 4,
      },
      {
        id: 'asset:bgm-pond:v1',
        kind: 'asset-audio',
        title: 'Pond Stroll',
        subtitle: 'account:elevenlabs-music-v2',
        assetId: 'bgm-pond',
        versionId: 'v1',
        url: '/motion-api/assets/bgm-pond/versions/v1/file',
        durationSec: 42,
        audioKind: 'music',
        waveform: [30, 50, 72, 60, 80, 48],
        createdAt: 5,
        updatedAt: 5,
      },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <SupportingAssetsSection
            assets={assets}
            onOpenArtifactId={onOpenArtifactId}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    // 5 assets show no filter pills or audio collapse toggle
    expect(container.querySelector('.om-sa-supporting-filters')).toBeNull();
    expect(container.querySelector('.om-sa-supporting-expand-btn')).toBeNull();

    // Horizontal visual rail (3 cards) appears above audio list (2 rows)
    const visualRail = container.querySelector('.om-sa-visual-rail')!;
    const audioList = container.querySelector('.om-sa-audio-list')!;
    expect(visualRail.querySelectorAll('.om-sa-visual-card')).toHaveLength(3);
    expect(audioList.querySelectorAll('.om-sa-audio-row')).toHaveLength(2);
    expect(visualRail.compareDocumentPosition(audioList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Every visual card renders a top-left modality badge ("图片" for images, "3D" for 3D)
    const badges = Array.from(visualRail.querySelectorAll('.om-sa-visual-type-badge')).map(el => el.textContent?.trim());
    expect(badges).toEqual(['图片', '图片', '3D']);

    // Raw routing IDs never leak into visible card copy
    expect(container.textContent).not.toContain('script:opendesign-3d');
    expect(container.textContent).not.toContain('account:');

    // 3D card displays the real offscreen-rendered 3D model snapshot instead of duplicating the 2D reference image
    const card3d = container.querySelector('.om-sa-visual-card[data-kind="asset-3d"]')!;
    expect(card3d.querySelector('img.om-sa-visual-3d-render')?.getAttribute('src')).toBe('data:image/png;base64,fake3drender');
    expect(card3d.textContent).toContain('1.4 MB');
    expect(card3d.textContent).toContain('含动画');

    // Sub-second SFX displays "0.5s" instead of "0:00" and resets waveform highlight cleanly on ended
    const audioRows = container.querySelectorAll('.om-sa-audio-row');
    expect(audioRows[0].textContent).toContain('音效');
    expect(audioRows[0].textContent).toContain('0.5s');
    expect(audioRows[0].textContent).not.toContain('0:00');
    expect(audioRows[0].querySelectorAll('.om-sa-audio-wave-btn rect')).toHaveLength(20);
    expect(audioRows[1].textContent).toContain('配乐');
    expect(audioRows[1].textContent).toContain('0:42');

    // Play -> ended resets played bars back to 0 (no stuck green waveform)
    const sfxAudio = audioRows[0].querySelector('audio') as HTMLAudioElement;
    await act(async () => {
      (audioRows[0].querySelector('.om-sa-audio-play-btn') as HTMLButtonElement).click();
    });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(onOpenArtifactId).not.toHaveBeenCalled();
    await act(async () => {
      sfxAudio.dispatchEvent(new Event('ended'));
    });
    expect(audioRows[0].querySelectorAll('.om-sa-audio-bar-played')).toHaveLength(0);
    expect(audioRows[0].querySelector('.om-sa-audio-time')?.textContent).toBe('0.5s');

    // Clicking 3D card opens centered 3D Lightbox with ModelAssetPreview (zero right-pane switch!)
    await act(async () => {
      (card3d.querySelector('.om-sa-visual-card-trigger') as HTMLButtonElement).click();
    });
    await flush();
    const modelPreview = document.querySelector('[data-testid="mock-model-preview"]');
    expect(modelPreview).toBeTruthy();
    expect(modelPreview?.getAttribute('data-model-src')).toBe('/motion-api/assets/glb-duck/versions/v1/file');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).toContain('1.4 MB');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).toContain('18.4k 面');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).not.toContain('script:');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // Explicit "Open in Viewer" inside 3D Lightbox calls onOpenArtifactId and closes lightbox
    const openViewerBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-lightbox-actions button')).find(
      btn => btn.textContent?.includes('在右侧预览打开') || btn.textContent?.includes('Open in Viewer'),
    )!;
    await act(async () => openViewerBtn.click());
    await flush();
    expect(onOpenArtifactId).toHaveBeenCalledWith('asset:glb-duck:v1');
    expect(document.querySelector('.om-sa-lightbox-popup')).toBeNull();

    // Clicking first image opens navigable Image Lightbox (1 / 2 -> ArrowRight -> 2 / 2)
    onOpenArtifactId.mockClear();
    const imgCard = container.querySelector('.om-sa-visual-card[data-kind="asset-image"] .om-sa-visual-card-trigger') as HTMLButtonElement;
    await act(async () => imgCard.click());
    await flush();
    expect(document.querySelector('.om-sa-lightbox-counter')?.textContent?.trim()).toBe('1 / 2');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).toContain('1024 × 1536');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).toContain('GPT Image 2');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    await flush();
    expect(document.querySelector('.om-sa-lightbox-counter')?.textContent?.trim()).toBe('2 / 2');
    expect(document.querySelector('.om-sa-lightbox-heading')?.textContent).toBe('Duck Concept');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    act(() => root!.unmount());
    root = null;
    expect(pauseSpy).toHaveBeenCalled();
  });

  it('keeps all visual items in a horizontal scrollable rail with left/right buttons, modality filter pills, and audio folding for large batches', async () => {
    const assets: SuperAgentArtifact[] = [];
    for (let i = 1; i <= 7; i += 1) {
      assets.push({
        id: `asset:img-${i}:v1`,
        kind: 'asset-image',
        title: `Scene Art ${i}`,
        url: `/motion-api/assets/img-${i}/versions/v1/file`,
        width: i % 2 === 0 ? 1024 : 1600,
        height: i % 2 === 0 ? 1536 : 900,
        createdAt: i,
        updatedAt: i,
      });
    }
    for (let i = 1; i <= 3; i += 1) {
      assets.push({
        id: `asset:glb-${i}:v1`,
        kind: 'asset-3d',
        title: `Prop 3D ${i}`,
        url: `/motion-api/assets/glb-${i}/versions/v1/file`,
        sizeBytes: 900_000,
        createdAt: 10 + i,
        updatedAt: 10 + i,
      });
    }
    for (let i = 1; i <= 6; i += 1) {
      assets.push({
        id: `asset:aud-${i}:v1`,
        kind: 'asset-audio',
        title: `Track ${i}`,
        url: `/motion-api/assets/aud-${i}/versions/v1/file`,
        durationSec: 5 * i,
        audioKind: i === 1 ? 'music' : 'sfx',
        createdAt: 20 + i,
        updatedAt: 20 + i,
      });
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={assets}
            onOpenArtifactId={vi.fn()}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // All 10 visual items sit in the single-row horizontal rail; audio folds to 4 + toggle for remaining 2
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(10);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(4);
    const expandAudioBtn = container.querySelector<HTMLButtonElement>('.om-sa-supporting-expand-btn')!;
    expect(expandAudioBtn.textContent).toContain('Show 2 more audio');

    // Modality filter pills show only non-empty buckets
    const filterTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-sa-supporting-filter-pill'));
    expect(filterTabs.map(btn => btn.textContent?.trim())).toEqual(['All', 'Images7', '3D3', 'Audio6']);

    // Simulate horizontal overflow -> right scroll button appears and scrolls the rail, then left scroll button appears
    const rail = container.querySelector<HTMLDivElement>('.om-sa-visual-rail')!;
    const scrollBySpy = vi.fn(({ left }: { left?: number }) => {
      rail.scrollLeft = Math.max(0, rail.scrollLeft + (left ?? 0));
      rail.dispatchEvent(new Event('scroll'));
    });
    Object.defineProperty(rail, 'clientWidth', { configurable: true, value: 420 });
    Object.defineProperty(rail, 'scrollWidth', { configurable: true, value: 1800 });
    (rail as unknown as { scrollBy: typeof scrollBySpy }).scrollBy = scrollBySpy;

    await act(async () => {
      rail.dispatchEvent(new Event('scroll'));
    });

    const nextBtn = container.querySelector<HTMLButtonElement>('.om-sa-rail-nav--next');
    expect(nextBtn).toBeTruthy();
    expect(container.querySelector('.om-sa-rail-nav--prev')).toBeNull();

    await act(async () => nextBtn!.click());
    expect(scrollBySpy).toHaveBeenCalledTimes(1);
    expect(rail.scrollLeft).toBeGreaterThan(0);
    expect(container.querySelector('.om-sa-rail-nav--prev')).toBeTruthy();

    // Expand audio -> reveals all 6 audio tracks inside bounded scrollable list
    await act(async () => expandAudioBtn.click());
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(6);
    expect(container.querySelector('.om-sa-audio-list')?.getAttribute('data-scrollable')).toBe('true');

    // Filter to 3D -> shows only 3D cards and hides audio rows
    const tab3d = filterTabs.find(btn => btn.textContent?.includes('3D'))!;
    await act(async () => tab3d.click());
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(3);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(0);
  });

  it('opens supporting video assets in the centered lightbox without switching the Viewer', async () => {
    const onOpenArtifactId = vi.fn();
    const videoArtifact: SuperAgentArtifact = {
      id: 'asset:vid-sup-1',
      kind: 'asset-video',
      title: 'Boss Intro Clip',
      assetId: 'vid-sup-1',
      versionId: 'v-1',
      url: '/motion-api/assets/vid-sup-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={[videoArtifact]}
            onOpenArtifactId={onOpenArtifactId}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const trigger = container.querySelector<HTMLButtonElement>('.om-sa-visual-card[data-kind="asset-video"] .om-sa-visual-card-trigger')!;
    await act(async () => trigger.click());
    await flush();

    expect(onOpenArtifactId).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')?.getAttribute('src')).toContain(
      '/motion-api/assets/vid-sup-1/versions/v-1/media',
    );
  });

  it('renders synchronized dot-matrix particle canvases on active live visual and audio generation cards without altering failed cards', async () => {
    const now = Date.now();
    const jobs: SuperAgentLiveMediaJob[] = [
      {
        id: 'job-img-1',
        capabilityId: 'image.generate',
        modality: 'image',
        title: 'Hero Sprite',
        state: 'running',
        stage: 'generating',
        startedAt: now - 4000,
        updatedAt: now,
      },
      {
        id: 'job-aud-1',
        capabilityId: 'audio.bgm',
        modality: 'audio',
        title: 'Main Theme',
        state: 'running',
        stage: 'generating',
        startedAt: now - 2000,
        updatedAt: now,
      },
      {
        id: 'job-img-fail',
        capabilityId: 'image.generate',
        modality: 'image',
        title: 'Failed Sketch',
        state: 'failed',
        stage: 'failed',
        startedAt: now - 8000,
        updatedAt: now - 1000,
      },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <LiveMediaShelf
            jobs={jobs}
            completedArtifacts={[]}
            onOpenArtifactId={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const activeVisual = container.querySelector('.om-sa-visual-card--live[data-live-state="running"]');
    expect(activeVisual?.getAttribute('data-loading-scheme')).toBe('particles');
    expect(activeVisual?.querySelector('canvas.om-sa-particles-canvas')).toBeTruthy();
    expect(activeVisual?.querySelector('.om-sa-particles-stage-shimmer')).toBeTruthy();
    expect(activeVisual?.querySelector('.om-sa-live-media-progress')).toBeNull();

    const activeAudio = container.querySelector('.om-sa-audio-row--live[data-live-state="running"]');
    expect(activeAudio?.getAttribute('data-loading-scheme')).toBe('particles');
    expect(activeAudio?.querySelector('canvas.om-sa-particles-canvas')).toBeTruthy();
    expect(activeAudio?.querySelector('.om-sa-live-media-progress')).toBeNull();

    const failedVisual = container.querySelector('.om-sa-visual-card--live[data-live-state="failed"]');
    expect(failedVisual?.getAttribute('data-loading-scheme')).toBeNull();
    expect(failedVisual?.querySelector('canvas.om-sa-particles-canvas')).toBeNull();
    expect(failedVisual?.querySelector('.om-sa-live-visual-stage')).toBeTruthy();
  });
});
