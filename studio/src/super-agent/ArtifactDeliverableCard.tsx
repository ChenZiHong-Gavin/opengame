import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Slider } from 'open-design-ui/slider';
import { detectGameAssetPreview } from '../../../shared/game-asset-preview';
import { useCallback, useEffect, useState } from 'react';
import type { DesignExportFormat } from '../../../shared/design-project';
import { gameGenreLabels, type GameGenre } from '../../../shared/game-contract';
import { isPlayableAdArtifact, type SuperAgentArtifact } from '../../../shared/super-agent';
import type { WebPublishTargetKind } from '../../../shared/web-publish';
import { Popover } from '../components/ui/Popover';
import { WebPublishPopover } from '../components/WebPublishPopover';
import { flushPendingRemixSaves, hasPendingRemixSaves } from '../motion/game/gameSkins';
import { designClient } from '../design/designClient';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { modelDisplayLabel } from '../motion/generationLabels';
import { isMediaArtifact } from './assetPresentation';
import { buildGamePublishOpenInput, resolveGameCloudTarget, resolvePublishableGameId } from './gamePublish/gamePublishEntry';
import { gamePublishActions, useGamePublishSession } from './gamePublish/gamePublishStore';
import {
  formatAudioClock,
  isInlineAudioArtifact,
  isLightboxMediaArtifact,
  MediaPreviewLightbox,
  resolveArtifactMediaUrl,
  useInlineAudioPlayer,
} from './MediaPreviewLightbox';

export type DeliverableTone = 'agent' | 'coding' | 'image' | 'video' | 'audio';

export type ArtifactDeliverableMeta = {
  icon: string;
  tone: DeliverableTone;
  typeLabel: string;
  primaryActionLabel: string;
  primaryActionIcon: string;
};

export type ArtifactCloudTarget = {
  targetKind: WebPublishTargetKind;
  targetId: string;
  embedUrl?: string;
  filePath?: string;
};

export function artifactDeliverableMeta(artifact: SuperAgentArtifact): ArtifactDeliverableMeta {
  switch (artifact.kind) {
    case 'design-project':
      if (artifact.scenario === 'deck' || artifact.scenario === 'document') {
        return {
          icon: 'slideshow-line',
          tone: 'audio',
          typeLabel: 'Slides & Docs',
          primaryActionLabel: 'Open editor',
          primaryActionIcon: 'slideshow-line',
        };
      }
      return {
        icon: 'layout-line',
        tone: 'agent',
        typeLabel: 'Interactive Prototype',
        primaryActionLabel: 'Open editor',
        primaryActionIcon: 'layout-line',
      };
    case 'motion-project':
      return {
        icon: 'movie-line',
        tone: 'video',
        typeLabel: 'Editable project',
        primaryActionLabel: 'Open editor',
        primaryActionIcon: 'movie-line',
      };
    case 'motion-export':
      return {
        icon: 'clapperboard-line',
        tone: 'video',
        typeLabel: 'Motion Video',
        primaryActionLabel: 'Play',
        primaryActionIcon: 'play-fill',
      };
    case 'asset-3d':
      return {
        icon: 'box-3-line',
        tone: 'agent',
        typeLabel: '3D',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    case 'workspace-file': {
      if (artifact.downloadUrl && !artifact.rootKey) {
        const lower = (artifact.filePath ?? artifact.title).toLowerCase();
        if (lower.endsWith('.pptx')) {
          return { icon: 'slideshow-line', tone: 'audio', typeLabel: 'PPTX', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        if (lower.endsWith('.pdf')) {
          return { icon: 'file-text-line', tone: 'audio', typeLabel: 'PDF', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        if (lower.endsWith('.zip')) {
          return { icon: 'download-2-line', tone: 'agent', typeLabel: 'ZIP', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        if (lower.endsWith('.html') || lower.endsWith('.htm')) {
          return { icon: 'global-line', tone: 'coding', typeLabel: 'HTML', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp')) {
          return { icon: 'image-line', tone: 'image', typeLabel: 'Image', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        return { icon: 'file-line', tone: 'agent', typeLabel: 'File', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
      }
      const kind = detectGameAssetPreview(artifact.filePath ?? artifact.title);
      return {
        icon: kind === 'glb' || kind === 'model' ? 'box-3-line' : 'file-line',
        tone: 'agent',
        typeLabel: kind === 'glb' || kind === 'model' ? '3D' : 'File',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    }
    case 'asset-image':
      return {
        icon: 'image-line',
        tone: 'image',
        typeLabel: 'Image Artwork',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    case 'asset-video':
      return {
        icon: 'film-line',
        tone: 'video',
        typeLabel: 'Video Asset',
        primaryActionLabel: 'Play',
        primaryActionIcon: 'play-fill',
      };
    case 'asset-audio':
      return {
        icon: 'music-2-line',
        tone: 'audio',
        typeLabel: 'Audio Track',
        primaryActionLabel: 'Play',
        primaryActionIcon: 'play-fill',
      };
    case 'brand-kit':
      return {
        icon: 'palette-line',
        tone: 'image',
        typeLabel: 'Brand Kit',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    case 'game-project':
      return {
        icon: 'gamepad-line',
        tone: 'agent',
        typeLabel: 'HTML Game',
        primaryActionLabel: 'Play game',
        primaryActionIcon: 'play-fill',
      };
    case 'web':
      return {
        icon: 'global-line',
        tone: 'coding',
        typeLabel: 'Web Page',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    default:
      return {
        icon: 'file-line',
        tone: 'agent',
        typeLabel: 'Artifact',
        primaryActionLabel: 'Open',
        primaryActionIcon: 'arrow-right-up-line',
      };
  }
}

export function resolveArtifactCloudTarget(artifact: SuperAgentArtifact): ArtifactCloudTarget | null {
  if (artifact.kind === 'game-project') {
    const gameTarget = resolveGameCloudTarget(artifact);
    return gameTarget ? { targetKind: 'game', ...gameTarget } : null;
  }
  if (artifact.kind === 'design-project' && artifact.projectId) {
    return { targetKind: 'design', targetId: artifact.projectId, filePath: artifact.entry };
  }
  if (artifact.kind === 'motion-project' && artifact.projectId) {
    return { targetKind: 'motion', targetId: artifact.projectId, filePath: artifact.entry };
  }
  return null;
}

const RAW_ARTIFACT_SUBTITLES = new Set([
  'prototype',
  'website',
  'deck',
  'document',
  'game',
  'motion',
  'video',
  'image',
  'audio',
  '3d',
  'brand-kit',
  'design-project',
  'motion-project',
  'game-project',
  'game studio',
  'design studio',
  'motion studio',
]);

const MODEL_ROUTING_PREFIX_RE = /^(?:account|opendesign|cloud|fal|atlascloud|openai|google|bytedance|elevenlabs|minimax|kling|runway|luma|vidu|suno|codex|custom|script|service):/i;

export function cleanArtifactModelPart(raw: string): string {
  const stripped = raw.replace(/^(?:script|service):/i, '');
  const display = modelDisplayLabel(undefined, stripped) ?? stripped;
  return display
    .replace(/\bGpt\b/g, 'GPT')
    .replace(/\bTts\b/g, 'TTS')
    .replace(/\bAsr\b/g, 'ASR')
    .replace(/\bHd\b/g, 'HD')
    .replace(/\b3d\b/gi, '3D')
    .replace(/\bOpendesign\b/gi, 'OpenDesign')
    .replace(/\bElevenlabs\b/gi, 'ElevenLabs')
    .replace(/\bV(\d)/g, 'v$1');
}

export function formatArtifactSubDetail(rawSub: string, t: (key: string) => string): string {
  if (!rawSub) return '';
  const parts = rawSub
    .split('·')
    .map(part => part.trim())
    .filter(part => part && !RAW_ARTIFACT_SUBTITLES.has(part.toLowerCase()))
    .map(part => {
      if (MODEL_ROUTING_PREFIX_RE.test(part)) {
        return cleanArtifactModelPart(part);
      }
      const genreKey = part.toLowerCase() as GameGenre;
      const mappedGenre = Object.hasOwn(gameGenreLabels, genreKey) ? gameGenreLabels[genreKey] : undefined;
      return mappedGenre ? t(mappedGenre) : t(part);
    });
  return parts.join(' · ');
}

function formatArtifactCardSubtitle(artifact: SuperAgentArtifact, t: (key: string) => string): string {
  const meta = artifactDeliverableMeta(artifact);
  const rawSub = (artifact.subtitle ?? '').trim();
  const subDetail = artifact.animation || formatArtifactSubDetail(rawSub, t);
  const orientationTag = artifact.kind === 'game-project' && artifact.scenario === 'portrait'
    ? t('Portrait 9:16')
    : '';
  if (isPlayableAdArtifact(artifact)) {
    return orientationTag ? `${t('Ad-revenue game')} · ${orientationTag}` : t('Ad-revenue game');
  }
  if (artifact.kind === 'game-project' && subDetail) {
    return orientationTag ? `${subDetail} · ${orientationTag}` : subDetail;
  }
  if (subDetail) {
    return orientationTag
      ? `${t(meta.typeLabel)} · ${subDetail} · ${orientationTag}`
      : `${t(meta.typeLabel)} · ${subDetail}`;
  }
  return orientationTag ? `${t(meta.typeLabel)} · ${orientationTag}` : t(meta.typeLabel);
}

function resolveMediaDownloadUrl(artifact: SuperAgentArtifact): string | undefined {
  if (artifact.kind === 'motion-export') {
    return artifact.downloadUrl || artifact.url;
  }
  if (artifact.kind === 'workspace-file' && artifact.downloadUrl) {
    return artifact.downloadUrl;
  }
  if (isMediaArtifact(artifact.kind)) {
    return artifact.downloadUrl || (artifact.url ? appendDownloadParam(artifact.url) : undefined);
  }
  return undefined;
}

function mediaDownloadExtension(kind: SuperAgentArtifact['kind']): string {
  if (kind === 'motion-export' || kind === 'asset-video') return 'mp4';
  if (kind === 'asset-audio') return 'mp3';
  if (kind === 'asset-3d') return 'glb';
  return 'png';
}

export function safeFilenameSlug(title: string, fallback: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

export function appendDownloadParam(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (!parsed.searchParams.has('download')) {
      parsed.searchParams.set('download', '1');
    }
    return parsed.origin === window.location.origin
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : parsed.href;
  } catch {
    return rawUrl.includes('?') ? `${rawUrl}&download=1` : `${rawUrl}?download=1`;
  }
}

export async function triggerFetchDownload(url: string, fallbackFilename: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Non-JSON error body; keep HTTP status.
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  const plainMatch = disposition.match(/filename="([^"]+)"/i);
  const filename = utf8Match?.[1]
    ? decodeURIComponent(utf8Match[1])
    : plainMatch?.[1] || fallbackFilename;
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1500);
  return filename;
}

const DECK_EXPORT_OPTIONS: { format: DesignExportFormat; label: string; icon: string }[] = [
  { format: 'pdf', label: 'Export PDF', icon: 'file-line' },
  { format: 'pptx', label: 'Export PPTX', icon: 'slideshow-line' },
  { format: 'html', label: 'Export HTML', icon: 'global-line' },
  { format: 'zip', label: 'Export ZIP', icon: 'download-2-line' },
];

const WEB_EXPORT_OPTIONS: { format: DesignExportFormat; label: string; icon: string }[] = [
  { format: 'zip', label: 'Export ZIP', icon: 'download-2-line' },
  { format: 'html', label: 'Export HTML', icon: 'global-line' },
  { format: 'open-design', label: 'OpenDesign ZIP', icon: 'layout-line' },
];

export type ArtifactDeliverableCardProps = {
  artifact: SuperAgentArtifact;
  previewGallery?: SuperAgentArtifact[];
  chatId?: string | null;
  layout?: 'default' | 'hero';
  isActiveInViewer?: boolean;
  onOpenArtifactId: (artifactId: string) => void;
  onCopyText?: (text: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenAccountSettings?: () => void;
  onOpenInDesignStudio?: (projectId: string) => void;
  onOpenInMotionStudio?: (projectId: string) => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
  onOpenInBrandKit?: (kitId?: string) => void;
};

/**
 * Universal post-task deliverable card inside the Super Agent conversation stream.
 * Guides users from any generated artifact (HTML game, Design prototype/deck,
 * Motion video, media asset, Brand Kit, or web page) straight into Preview/Play,
 * OpenDesign Cloud deploy & sharing, or direct export/download.
 */
function withRevisionQuery(url: string, revision?: string): string {
  if (!revision || /[?&]rev=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}rev=${encodeURIComponent(revision)}`;
}

function buildCoverCandidates(artifact: SuperAgentArtifact): string[] {
  const candidates: string[] = [];
  const pushUnique = (raw?: string | null) => {
    if (!raw) return;
    const normalized = raw.trim().replace(/^\/api\//, '/motion-api/');
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  };

  if (artifact.kind === 'game-project') {
    if (artifact.previewUrl) {
      pushUnique(withRevisionQuery(artifact.previewUrl, artifact.revision));
    }
    if (artifact.projectId) {
      const base = `/motion-api/games/${encodeURIComponent(artifact.projectId)}/play`;
      pushUnique(withRevisionQuery(`${base}/assets/cover.png`, artifact.revision));
      pushUnique(withRevisionQuery(`${base}/cover.webp`, artifact.revision));
    }
    return candidates;
  }

  if (artifact.kind === 'asset-image') {
    pushUnique(artifact.previewUrl || artifact.url);
    return candidates;
  }

  if (artifact.previewUrl) {
    pushUnique(artifact.previewUrl);
  }
  return candidates;
}

export function ArtifactDeliverableCard({
  artifact,
  previewGallery,
  chatId = null,
  layout = 'default',
  isActiveInViewer = false,
  onOpenArtifactId,
  onCopyText,
  onNotify,
  onOpenAccountSettings,
  onOpenInDesignStudio: _onOpenInDesignStudio,
  onOpenInMotionStudio: _onOpenInMotionStudio,
  onOpenInAssets,
  onOpenInBrandKit,
}: ArtifactDeliverableCardProps) {
  const { t } = useI18n();
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [coverIdx, setCoverIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setCoverIdx(0);
  }, [artifact.id, artifact.revision, artifact.previewUrl, artifact.url]);

  const meta = artifactDeliverableMeta(artifact);
  const isHero = layout === 'hero';
  const subtitleText = formatArtifactCardSubtitle(artifact, t);
  const cloudTarget = resolveArtifactCloudTarget(artifact);
  // Game publish wizard: only local workspace game projects can be packaged/published to platforms.
  const publishGameId = resolvePublishableGameId(artifact);
  const publishSession = useGamePublishSession(publishGameId ? artifact.id : null);
  const publishPanelOpen = Boolean(publishGameId && isActiveInViewer && publishSession?.open);

  const inlineAudio = isInlineAudioArtifact(artifact);
  const lightboxMedia = isLightboxMediaArtifact(artifact);
  const isDirectExportDownload = artifact.kind === 'workspace-file' && Boolean(artifact.downloadUrl) && !artifact.rootKey;
  const usesInlinePreview = inlineAudio || lightboxMedia || isDirectExportDownload;
  const audioUrl = inlineAudio ? resolveArtifactMediaUrl(artifact) : null;

  const audio = useInlineAudioPlayer({
    artifactId: artifact.id,
    enabled: inlineAudio,
    onFallbackOpen: () => onOpenArtifactId(artifact.id),
    onPlaybackError: () => onNotify?.(t('Could not play audio'), 'error'),
  });

  const handlePrimaryAction = () => {
    if (isDirectExportDownload && artifact.downloadUrl) {
      void handleDirectDownload(artifact.downloadUrl, artifact.title);
      return;
    }
    if (inlineAudio) {
      void audio.toggle();
      return;
    }
    if (lightboxMedia) {
      setLightboxOpen(true);
      return;
    }
    onOpenArtifactId(artifact.id);
  };

  const coverCandidates = buildCoverCandidates(artifact);
  const thumbUrl = coverCandidates[coverIdx] ?? null;
  const stageVideoUrl = !thumbUrl && (artifact.kind === 'motion-export' || artifact.kind === 'asset-video')
    ? (artifact.url || artifact.downloadUrl)?.replace(/^\/api\//, '/motion-api/') ?? null
    : null;
  const hasVisualStage = isHero && Boolean(thumbUrl || stageVideoUrl);
  const isPortraitCover = Boolean(thumbUrl && artifact.kind === 'game-project' && artifact.scenario === 'portrait');
  const isPortraitCapture = Boolean(isPortraitCover && thumbUrl && /\/assets\/cover\.png(?:$|\?)/i.test(thumbUrl));
  const isWideThumb = Boolean(thumbUrl && artifact.kind === 'game-project' && !isPortraitCover);
  const isPlayableStage = artifact.kind === 'game-project'
    || artifact.kind === 'motion-export'
    || artifact.kind === 'asset-video';
  const showViewerActiveState = !usesInlinePreview && isActiveInViewer;
  const isMotionProjectOpen = showViewerActiveState && artifact.kind === 'motion-project';
  const primaryLabel = inlineAudio
    ? t(audio.playing ? 'Pause' : 'Play')
    : isMotionProjectOpen
      ? t('Editable project open')
      : showViewerActiveState
        ? t(artifact.kind === 'game-project' ? 'Playing in Viewer' : 'Previewing in Viewer')
        : t(meta.primaryActionLabel);
  const primaryIcon = inlineAudio
    ? (audio.playing ? 'pause-fill' : 'play-fill')
    : showViewerActiveState
      ? 'check-line'
      : meta.primaryActionIcon;

  const isDeckDesign = artifact.kind === 'design-project'
    && (artifact.scenario === 'deck' || artifact.scenario === 'document');
  const designExportOptions = isDeckDesign ? DECK_EXPORT_OPTIONS : WEB_EXPORT_OPTIONS;

  const handleToggleGamePublish = () => {
    if (!publishGameId) return;
    if (publishPanelOpen) {
      gamePublishActions.close(artifact.id);
      return;
    }
    const input = buildGamePublishOpenInput(artifact, { chatId });
    if (!input) return;
    gamePublishActions.open(input);
    onOpenArtifactId(artifact.id);
  };

  const handleGameExport = async () => {
    if (!artifact.projectId || exportBusy) return;
    setExportBusy(true);
    try {
      if (hasPendingRemixSaves(artifact.projectId)) {
        await flushPendingRemixSaves(artifact.projectId);
      }
      const fallback = `${safeFilenameSlug(artifact.title, artifact.projectId)}.zip`;
      const filename = await triggerFetchDownload(
        `/motion-api/games/${encodeURIComponent(artifact.projectId)}/export`,
        fallback,
      );
      onNotify?.(t('Exported {name}', { name: filename }), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Export failed'), 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const handleDesignExport = async (format: DesignExportFormat) => {
    if (!artifact.projectId || exportBusy) return;
    setExportMenuOpen(false);
    setExportBusy(true);
    try {
      const filename = await designClient.downloadExport(artifact.projectId, {
        format,
        filePath: artifact.entry ?? null,
      });
      onNotify?.(t('Exported {name}', { name: filename }), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Export failed'), 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const handleDirectDownload = useCallback(async (url: string, fallbackName: string) => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const filename = await triggerFetchDownload(url, fallbackName);
      onNotify?.(t('Downloaded {name}', { name: filename }), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Download failed'), 'error');
    } finally {
      setExportBusy(false);
    }
  }, [exportBusy, onNotify, t]);

  const handleDownloadMediaArtifact = useCallback((target: SuperAgentArtifact) => {
    const url = resolveMediaDownloadUrl(target);
    if (!url) return;
    const ext = mediaDownloadExtension(target.kind);
    void handleDirectDownload(url, `${safeFilenameSlug(target.title, target.id)}.${ext}`);
  }, [handleDirectDownload]);

  const mediaDownloadUrl = resolveMediaDownloadUrl(artifact);

  const isExternalWebUrl = artifact.kind === 'web' && Boolean(artifact.url && /^https?:\/\//i.test(artifact.url));

  const coverVisual = (
    <span
      className={thumbUrl && artifact.kind === 'asset-image' ? 'om-sa-deliverable-icon motion-color-checkerboard' : 'om-sa-deliverable-icon'}
      data-tone={meta.tone}
      data-wide={isWideThumb || undefined}
      data-portrait={isPortraitCover || undefined}
      aria-hidden="true"
    >
      {thumbUrl ? (
        <img
          className="om-sa-deliverable-thumb"
          src={thumbUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setCoverIdx(idx => idx + 1)}
        />
      ) : inlineAudio ? (
        <RemixIcon name={audio.playing ? 'pause-fill' : meta.icon} size={20} />
      ) : (
        <RemixIcon name={meta.icon} size={20} />
      )}
    </span>
  );

  const inlineAudioBar = inlineAudio && audio.hasProgress ? (
    <div className="om-sa-deliverable-audio-player">
      <Slider
        label={t('Audio progress')}
        className="om-sa-deliverable-audio-slider"
        min={0}
        max={audio.duration > 0 ? audio.duration : 1}
        step={0.1}
        value={audio.duration > 0 ? Math.min(audio.time, audio.duration) : 0}
        disabled={audio.duration <= 0}
        onPreview={audio.seek}
        onCommit={audio.seek}
      />
      <span className="om-sa-deliverable-audio-time">
        {formatAudioClock(audio.time)}
        {audio.duration > 0 ? ` / ${formatAudioClock(audio.duration)}` : ''}
      </span>
    </div>
  ) : null;

  const actionsBar = (
    <div className="om-sa-deliverable-actions" role="group" aria-label={t('Artifact actions')}>
      <Button
        variant="plain"
        type="button"
        className="om-sa-deliverable-btn"
        data-primary
        data-viewer-active={showViewerActiveState || undefined}
        data-playing={inlineAudio && audio.playing ? 'true' : undefined}
        aria-pressed={inlineAudio ? audio.playing : undefined}
        onClick={handlePrimaryAction}
      >
        {!isMotionProjectOpen && <RemixIcon name={primaryIcon} size={13} />}
        <span>{primaryLabel}</span>
      </Button>

      {publishGameId && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn om-sa-deliverable-publish-btn"
          data-active={publishPanelOpen || undefined}
          aria-pressed={publishPanelOpen}
          onClick={handleToggleGamePublish}
        >
          <RemixIcon name="upload-2-line" size={13} />
          <span>{t('Publish')}</span>
        </Button>
      )}

      {cloudTarget && (
        <WebPublishPopover
          lazy
          compact
          side="top"
          align="start"
          targetKind={cloudTarget.targetKind}
          targetId={cloudTarget.targetId}
          embedUrl={cloudTarget.embedUrl}
          filePath={cloudTarget.filePath}
          title={artifact.title}
          revisionKey={artifact.revision ?? String(artifact.updatedAt)}
          triggerLabel={t('Share')}
          triggerIcon="share-forward-line"
          triggerClassName="om-sa-deliverable-btn"
          onOpenAccount={onOpenAccountSettings}
          onNotify={onNotify}
        />
      )}

      {artifact.kind === 'game-project' && artifact.projectId && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          disabled={exportBusy}
          onClick={() => void handleGameExport()}
        >
          <RemixIcon name={exportBusy ? 'loader-4-line' : 'download-2-line'} size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} />
          <span>{t('Export ZIP')}</span>
        </Button>
      )}

      {artifact.kind === 'design-project' && artifact.projectId && (
        <Popover
          open={exportMenuOpen}
          onOpenChange={setExportMenuOpen}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Export')}
          className="om-sa-browser-menu-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-deliverable-btn"
              disabled={exportBusy}
              aria-expanded={exportMenuOpen}
            >
              <RemixIcon name={exportBusy ? 'loader-4-line' : 'download-2-line'} size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} />
              <span>{t('Export')}</span>
              <RemixIcon name="arrow-down-s-line" size={12} />
            </Button>
          }
        >
          <div className="om-sa-browser-menu" role="menu" aria-label={t('Export formats')}>
            {designExportOptions.map(option => (
              <Button
                key={option.format}
                variant="plain"
                type="button"
                role="menuitem"
                className="om-sa-browser-menu-item"
                onClick={() => void handleDesignExport(option.format)}
              >
                <RemixIcon name={option.icon} size={14} />
                <span>{t(option.label)}</span>
              </Button>
            ))}
          </div>
        </Popover>
      )}

      {mediaDownloadUrl && !isDirectExportDownload && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          disabled={exportBusy}
          onClick={() => handleDownloadMediaArtifact(artifact)}
        >
          <RemixIcon name={exportBusy ? 'loader-4-line' : 'download-2-line'} size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} />
          <span>{t('Download')}</span>
        </Button>
      )}

      {isMediaArtifact(artifact.kind) && artifact.assetId && onOpenInAssets && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          onClick={() => onOpenInAssets(artifact.assetId!, artifact.versionId)}
        >
          <RemixIcon name="folder-open-line" size={13} />
          <span>{t('Open in Assets')}</span>
        </Button>
      )}

      {artifact.kind === 'brand-kit' && artifact.kitId && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          disabled={exportBusy}
          onClick={() =>
            void handleDirectDownload(
              `/motion-api/brand-kits/${encodeURIComponent(artifact.kitId!)}/files/package.zip`,
              `${safeFilenameSlug(artifact.title, artifact.kitId!)}.zip`,
            )
          }
        >
          <RemixIcon name={exportBusy ? 'loader-4-line' : 'download-2-line'} size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} />
          <span>{t('Export ZIP')}</span>
        </Button>
      )}

      {artifact.kind === 'brand-kit' && onOpenInBrandKit && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          onClick={() => onOpenInBrandKit(artifact.kitId)}
        >
          <RemixIcon name="palette-line" size={13} />
          <span>{t('Open in Brand Kit')}</span>
        </Button>
      )}

      {isExternalWebUrl && onCopyText && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          onClick={() => onCopyText(artifact.url!)}
        >
          <RemixIcon name="link" size={13} />
          <span>{t('Copy link')}</span>
        </Button>
      )}

      {isExternalWebUrl && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          onClick={() => window.open(artifact.url!, '_blank', 'noopener,noreferrer')}
        >
          <RemixIcon name="external-link-line" size={13} />
          <span>{t('Open in browser')}</span>
        </Button>
      )}
    </div>
  );

  return (
    <>
      <div
        className="om-sa-deliverable-card"
        data-kind={artifact.kind}
        data-layout={isHero ? 'hero' : undefined}
        data-has-stage={hasVisualStage || undefined}
        data-wide-cover={isWideThumb || undefined}
        data-portrait-cover={isPortraitCover || undefined}
        data-viewer-active={showViewerActiveState || undefined}
        data-playing={inlineAudio && audio.playing ? 'true' : undefined}
      >
        {inlineAudio && audioUrl && (
          <audio
            ref={audio.ref}
            src={audioUrl}
            preload="none"
            onError={() => onNotify?.(t('Could not play audio'), 'error')}
            {...audio.audioProps}
          />
        )}

        {isHero && hasVisualStage ? (
          <>
            <Button
              variant="plain"
              type="button"
              className="om-sa-deliverable-stage"
              data-stage-mode={isPortraitCapture ? 'portrait-frame' : 'full-bleed'}
              data-playable={isPlayableStage || undefined}
              aria-label={`${primaryLabel}: ${artifact.title}`}
              onClick={handlePrimaryAction}
            >
              {thumbUrl ? (
                isPortraitCapture ? (
                  <>
                    <img
                      className="om-sa-deliverable-stage-backdrop"
                      src={thumbUrl}
                      alt=""
                      aria-hidden="true"
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="om-sa-deliverable-stage-phone" aria-hidden="true">
                      <img
                        className="om-sa-deliverable-stage-phone-img"
                        src={thumbUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        onError={() => setCoverIdx(idx => idx + 1)}
                      />
                    </span>
                  </>
                ) : (
                  <img
                    className="om-sa-deliverable-stage-img"
                    src={thumbUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={() => setCoverIdx(idx => idx + 1)}
                  />
                )
              ) : stageVideoUrl ? (
                <video
                  className="om-sa-deliverable-stage-img"
                  src={stageVideoUrl}
                  muted
                  playsInline
                  preload="metadata"
                />
              ) : null}
              <span className="om-sa-deliverable-stage-scrim" aria-hidden="true" />
              {isPlayableStage && !showViewerActiveState && (
                <span className="om-sa-deliverable-stage-play" aria-hidden="true">
                  <RemixIcon name="play-fill" size={20} />
                </span>
              )}
            </Button>
            <div className="om-sa-deliverable-hero-footer">
              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-main"
                onClick={handlePrimaryAction}
              >
                <span className="om-sa-deliverable-meta">
                  <strong title={artifact.title}>{artifact.title}</strong>
                  <small>{subtitleText}</small>
                </span>
              </Button>
              {actionsBar}
            </div>
          </>
        ) : isHero ? (
          <div className="om-sa-deliverable-hero-compact">
            <Button
              variant="plain"
              type="button"
              className="om-sa-deliverable-main"
              onClick={handlePrimaryAction}
            >
              {coverVisual}
              <span className="om-sa-deliverable-meta">
                <strong title={artifact.title}>{artifact.title}</strong>
                <small>{subtitleText}</small>
              </span>
            </Button>
            {inlineAudioBar}
            {actionsBar}
          </div>
        ) : (
          <>
            <Button
              variant="plain"
              type="button"
              className="om-sa-deliverable-main"
              onClick={handlePrimaryAction}
            >
              {coverVisual}
              <span className="om-sa-deliverable-meta">
                <strong title={artifact.title}>{artifact.title}</strong>
                <small>{subtitleText}</small>
              </span>
              {!usesInlinePreview && (
                <span className="om-sa-deliverable-open-cue" aria-hidden="true">
                  <RemixIcon name={isExternalWebUrl ? 'arrow-right-up-line' : 'arrow-right-s-line'} size={16} />
                </span>
              )}
            </Button>
            {inlineAudioBar}
            {actionsBar}
          </>
        )}
      </div>

      {lightboxMedia && (
        <MediaPreviewLightbox
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          artifact={artifact}
          gallery={previewGallery}
          formatSubtitle={item => formatArtifactCardSubtitle(item, t)}
          resolveDownloadUrl={resolveMediaDownloadUrl}
          downloadBusy={exportBusy}
          onDownload={handleDownloadMediaArtifact}
          onOpenInAssets={onOpenInAssets}
          onOpenArtifactId={onOpenArtifactId}
        />
      )}
    </>
  );
}
