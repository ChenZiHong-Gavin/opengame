import { Dialog } from '@base-ui/react/dialog';
import { flushSync } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Suspense, useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { LOCAL_DIRECT_RUNTIME_ID, type AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { hostAppLabel, pickDefaultAgent } from '../../../shared/host-default-agent';
import { defaultEngineForRuntime, effectiveEngineForRuntime } from './runtimeDefaultEngine';
import type { AgentChoice, LocalAgent } from '../../../shared/local-agents';
import { assetMediaUrl, parseLibraryAssetRef, type LibraryAsset } from '../../../shared/asset-library';
import { assetRequest } from '../motion/assetClient';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { motionApi } from '../motion/useWorkspace';
import { detectGameAssetPreview } from '../../../shared/game-asset-preview';
import { assetKindForModality, isMediaArtifact, mediaArtifactAttachment, presentedAssetIds } from './assetPresentation';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { designRoutes } from '../../../shared/design-project';
import type { GameCard } from '../../../shared/game-contract';
import type { ProviderSetupEntry } from '../../../shared/workspace-url';
import {
  NEW_VIEWER_TAB_ID,
  SUPER_AGENT_API,
  safeBrowserTabId,
  summarizeSuperAgentChat,
  type SuperAgentActionCard,
  type SuperAgentArtifact,
  type SuperAgentChat,
  type SuperAgentDesignModuleId,
  type SuperAgentEngine,
  type SuperAgentChatSummary,
  type SuperAgentContextTag,
  type SuperAgentFileOperation,
  type SuperAgentFollowUpMode,
  type SuperAgentIntent,
  type SuperAgentPermissionMode,
  type SuperAgentPromptSegment,
  type SuperAgentResourceAttachment,
  type SuperAgentResourceCatalog,
} from '../../../shared/super-agent';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { RouteSurfaceFallback } from '../motion/RouteSurfaceFallback';
import { consumeSuperAgentHandoff, holdSuperAgentHandoff, queueSuperAgentHandoff, subscribeSuperAgentHandoff } from '../motion/superAgentHandoff';
import { readSuperAgentPromptLink, withoutSuperAgentPromptLink } from './superAgentPromptLink';
import {
  fetchExternalPlayableCatalog,
  getExternalPlayableGameById,
  isExternalEmbedRemixBlocked,
} from '../motion/game/externalPlayableGames';
import { bundledGames, communityGames, gameApi } from '../motion/game/gameCatalog';
import { ORIGINAL_SKIN_ID, buildRemixStateInput, claimAgentEdit, clearAgentEdit, getRemixState, recordGameCopy, remixTemplateFor } from '../motion/game/gameSkins';
import type { GameRemixOverrides } from './GameRemixHost';
import { useGameFeedController } from '../motion/game/gameFeedEngine';
import { isMultiplayerGameArtifact, localizedGameTitle, toGameArtifact, toGameResourceAttachment } from '../motion/game/gameSuperAgent';
import { reportGameAction, reportGameClick, reportGameCreate, type LeaderboardOrigin } from '../motion/game/gameTracking';
import { GameBuildWaitBanner, notifyBuildFinishedInBackground } from './GameBuildWait';
import { buildWaitTitleFrom, finishedBuildPhase, updateBuildWait, useBuildWait, writeBuildWait } from './buildWaitStore';
import { gatewayRequest } from '../motion/gatewayClient';
import { openAgentRuntimesSettings, useAgentRuntimes } from '../motion/useAgentRuntimes';
import { notifyAgentsChanged, useLocalAgents } from '../motion/useLocalAgents';
import { resolveFableAgentSelection, type FableAgentSelectionMatch } from '../motion/model-hubs/fableCollection';
import { preloadableLazyWithChunkReload } from '../utils/chunkReload';
import { savedPermissionMode, savePermissionMode, useFollowUpBehavior } from '../utils/superAgentPreferences';
import {
  upsertChatSummary,
  useBackgroundTasksPolling,
  useOptionalAgentTasks,
} from './AgentTasksContext';
import { ConversationSidebar } from './ConversationSidebar';
import {
  bindGamePublishChatIfUnbound,
  closeGamePublishIfActive,
  unbindGamePublishChatIfActive,
} from './gamePublish/gamePublishLifecycle';
import { useReadTaskResults } from './useReadTaskResults';
import { useLaunchHostAgent } from './launchHost';
import type { ComposerCommandId } from './ComposerMentionMenu';
import { ConversationStream, type AgentSelection } from './ConversationStream';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import { resourceKey } from './ResourcePickerDialog';

const LazySupportingAssetLightbox = preloadableLazyWithChunkReload(() =>
  Promise.all([
    import('./SupportingAssetsSection'),
    ensureActiveLocaleNamespaces(['assets']).catch(() => {}),
  ]).then(([module]) => ({ default: module.SupportingAssetLightbox })),
);
import {
  approveSuperAgentAction,
  closeSuperAgentBrowserTab,
  compactSuperAgentChat,
  createSuperAgentChat,
  deleteSuperAgentChat,
  deleteSuperAgentQueuedMessage,
  dismissExternalSuperAgentTask,
  enqueueSuperAgentMessage,
  fetchWorkspaceResources,
  getSuperAgentChat,
  listSuperAgentChats,
  peekCachedSuperAgentChat,
  peekCachedSuperAgentChatList,
  peekCachedSuperAgentExternalTasks,
  peekCachedWorkspaceResources,
  prefetchSuperAgentChat,
  seedCachedSuperAgentChat,
  sendSuperAgentQueuedMessageNow,
  startSuperAgentTurn,
  stopSuperAgentChat,
  submitSuperAgentFeedback,
  subscribeSuperAgentChat,
  superAgentSessionExportUrl,
  updateSuperAgentChat,
  updateSuperAgentQueuedMessage,
} from './superAgentClient';
import './superAgent.css';

type InternalArtifactRoute =
  | { kind: 'artifact'; artifactId: string }
  | { kind: 'library-asset'; assetId: string; versionId: string; canonicalUrl: string }
  | { kind: 'workspace-file'; path: string; rootKey?: string };

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

function isSameAppOrigin(parsed: URL, currentOrigin?: string): boolean {
  if (!currentOrigin) return false;
  try {
    const current = new URL(currentOrigin);
    if (parsed.origin === current.origin) return true;
    return parsed.protocol === current.protocol
      && parsed.port === current.port
      && isLoopbackHost(parsed.hostname)
      && isLoopbackHost(current.hostname);
  } catch {
    return false;
  }
}

function decodePathSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseLibraryAssetPath(pathname: string): { assetId: string; versionId: string } | null {
  const match = pathname.match(/^\/(?:motion-api|api)\/assets\/([^/?#]+)\/versions\/([^/?#]+)\/(?:file|media)\/?$/i);
  if (!match) return null;
  const assetId = decodePathSegment(match[1]);
  const versionId = decodePathSegment(match[2]);
  return assetId && versionId ? { assetId, versionId } : null;
}

function normalizeInternalPathForMatch(rawUrl: string, currentOrigin?: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) {
    return trimmed.split(/[?#]/)[0].replace(/^\/api\//i, '/motion-api/');
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (!isSameAppOrigin(parsed, currentOrigin)) return null;
      return parsed.pathname.replace(/^\/api\//i, '/motion-api/');
    } catch {
      return null;
    }
  }
  return null;
}

function matchLibraryAssetRoute(
  assetRef: { assetId: string; versionId: string },
  artifacts: readonly SuperAgentArtifact[],
  currentOrigin?: string,
): InternalArtifactRoute {
  const existing =
    artifacts.find(
      item => !item.animation && item.assetId === assetRef.assetId && (!item.versionId || item.versionId === assetRef.versionId),
    )
    ?? artifacts.find(item => item.id === `asset:${assetRef.assetId}:${assetRef.versionId}`)
    ?? artifacts.find(item => {
      if (!item.url) return false;
      const itemPath = normalizeInternalPathForMatch(item.url, currentOrigin);
      const itemRef = itemPath ? parseLibraryAssetPath(itemPath) : null;
      return Boolean(itemRef && itemRef.assetId === assetRef.assetId && itemRef.versionId === assetRef.versionId);
    });
  if (existing) return { kind: 'artifact', artifactId: existing.id };
  return {
    kind: 'library-asset',
    assetId: assetRef.assetId,
    versionId: assetRef.versionId,
    canonicalUrl: assetMediaUrl(assetRef.assetId, assetRef.versionId),
  };
}

export function resolveInternalArtifactRoute(
  rawTarget: string,
  artifacts: readonly SuperAgentArtifact[],
  currentOrigin?: string,
): InternalArtifactRoute | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;

  // Resolve local disk paths under `<dataDir>/asset-library/files/<assetId>/<versionId>/<file>`
  // (e.g. from tool-output filePath links in assistant Markdown) into native library assets.
  const directLibraryRef = parseLibraryAssetRef(trimmed, currentOrigin);
  if (directLibraryRef) {
    return matchLibraryAssetRoute(directLibraryRef, artifacts, currentOrigin);
  }

  let parsed: URL;
  if (trimmed.startsWith('/')) {
    try {
      parsed = new URL(trimmed, currentOrigin || 'http://localhost');
    } catch {
      return null;
    }
  } else if (/^https?:\/\//i.test(trimmed)) {
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (!isSameAppOrigin(parsed, currentOrigin)) return null;
  } else {
    return null;
  }

  const pathname = parsed.pathname;

  const assetRef = parseLibraryAssetPath(pathname);
  if (assetRef) {
    return matchLibraryAssetRoute(assetRef, artifacts, currentOrigin);
  }

  const fileContentMatch = pathname.match(/^\/(?:motion-api|api)\/super-agent\/file-content\/?$/i);
  if (fileContentMatch) {
    const filePath = parsed.searchParams.get('path')?.trim();
    if (filePath) {
      const nestedLibraryRef = parseLibraryAssetRef(filePath, currentOrigin);
      if (nestedLibraryRef) {
        return matchLibraryAssetRoute(nestedLibraryRef, artifacts, currentOrigin);
      }
      const rootKey = parsed.searchParams.get('rootKey')?.trim() || undefined;
      return { kind: 'workspace-file', path: filePath, rootKey };
    }
  }

  const gamePlayMatch = pathname.match(/^\/(?:motion-api|api)\/games\/([^/?#]+)\/play(?:\/(.+))?$/i);
  if (gamePlayMatch) {
    const gameId = decodePathSegment(gamePlayMatch[1]);
    const rawSubpath = gamePlayMatch[2]
      ? gamePlayMatch[2].split('/').map(decodePathSegment).join('/').replace(/^\/+/, '')
      : '';
    if (rawSubpath && detectGameAssetPreview(rawSubpath) !== null) {
      return { kind: 'workspace-file', path: rawSubpath, rootKey: `game:${gameId}` };
    }
    const existing = artifacts.find(
      item => item.kind === 'game-project' && (item.projectId === gameId || item.id === `game:${gameId}`),
    );
    if (existing) return { kind: 'artifact', artifactId: existing.id };
  }

  const gameMatch = pathname.match(/^\/(?:motion-api|api)\/games\/([^/?#]+)\//i);
  if (gameMatch) {
    const gameId = decodePathSegment(gameMatch[1]);
    const existing = artifacts.find(
      item => item.kind === 'game-project' && (item.projectId === gameId || item.id === `game:${gameId}`),
    );
    if (existing) return { kind: 'artifact', artifactId: existing.id };
  }

  const designMatch = pathname.match(/^\/(?:motion-api|api)\/design\/raw\/([^/?#]+)\//i);
  if (designMatch) {
    const designId = decodePathSegment(designMatch[1]);
    const existing = artifacts.find(
      item => item.kind === 'design-project' && (item.projectId === designId || item.id === `design:${designId}`),
    );
    if (existing) return { kind: 'artifact', artifactId: existing.id };
  }

  const normalizedTargetPath = pathname.replace(/^\/api\//i, '/motion-api/');
  const directMatch = artifacts.find(item => {
    if (!item.url) return false;
    const itemPath = normalizeInternalPathForMatch(item.url, currentOrigin);
    return Boolean(itemPath && itemPath === normalizedTargetPath);
  });
  return directMatch ? { kind: 'artifact', artifactId: directMatch.id } : null;
}

function artifactKindFromContentType(contentType: string | null): 'asset-3d' | 'asset-audio' | 'asset-video' | 'asset-image' | null {
  if (!contentType) return null;
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'model/gltf-binary' || mime === 'model/gltf+json') return 'asset-3d';
  if (mime.startsWith('audio/')) return 'asset-audio';
  if (mime.startsWith('video/')) return 'asset-video';
  if (mime.startsWith('image/')) return 'asset-image';
  return null;
}

function modeChatIntent(mode?: SuperAgentCreationModeId | null): SuperAgentIntent | undefined {
  if (mode === 'game') return 'game';
  if (mode === 'design') return 'design';
  if (mode === 'research') return 'research';
  if (mode === 'visualization') return 'visualization';
  if (mode === 'motion' || mode === 'media') return 'video';
  return undefined;
}

function presentChatArtifacts(artifacts: SuperAgentArtifact[]) {
  const motionExports = artifacts.filter((item): item is SuperAgentArtifact & { projectId: string } =>
    item.kind === 'motion-export' && Boolean(item.projectId && item.downloadUrl));
  const latestByProject = new Map<string, SuperAgentArtifact>();
  for (const item of motionExports) {
    const latest = latestByProject.get(item.projectId);
    if (!latest || (item.exportRequestedAt ?? item.createdAt) >= (latest.exportRequestedAt ?? latest.createdAt)) {
      latestByProject.set(item.projectId, item);
    }
  }
  const replaced = new Map<string, string>();
  for (const item of motionExports) {
    const latest = latestByProject.get(item.projectId);
    if (latest && latest.id !== item.id) replaced.set(item.id, latest.id);
  }
  return {
    artifacts: replaced.size ? artifacts.filter(item => !replaced.has(item.id)) : artifacts,
    replaced,
  };
}

const ArtifactBrowserPane = preloadableLazyWithChunkReload(() =>
  Promise.all([
    import('./ArtifactBrowserPane'),
    ensureActiveLocaleNamespaces(['design', 'editor']).catch(() => {}),
  ]).then(([m]) => ({ default: m.ArtifactBrowserPane })),
);

export const preloadArtifactBrowserPane = ArtifactBrowserPane.preload;

const MIN_CENTER_WIDTH = 300;
const MIN_VIEWER_WIDTH = 320;
const RESIZER_SIZE = 1;
const COMPACT_THREE_PANE_WIDTH = 1180;
const COMPACT_STAGE_THREE_PANE_WIDTH = 1440;
const MIN_STACKED_CHAT_HEIGHT = 220;
const MIN_STACKED_VIEWER_HEIGHT = 160;
const STACKED_MOTION_EDITOR_HEIGHT = 480;

export function clampSuperAgentViewerWidth(
  desiredWidth: number,
  totalWidth: number,
  sidebarWidth: number,
): number {
  const desired = Math.round(desiredWidth);
  if (totalWidth <= 0) {
    return Math.max(MIN_VIEWER_WIDTH, Math.min(960, desired));
  }
  const available = Math.max(0, Math.floor(totalWidth - sidebarWidth - RESIZER_SIZE));
  if (available <= MIN_CENTER_WIDTH + MIN_VIEWER_WIDTH) {
    return Math.max(240, Math.floor(available * 0.55));
  }
  const maxViewer = Math.max(
    MIN_VIEWER_WIDTH,
    Math.min(Math.floor(available * 0.72), available - MIN_CENTER_WIDTH),
  );
  return Math.max(MIN_VIEWER_WIDTH, Math.min(maxViewer, desired));
}

export function stackedArtifactViewerHeight(totalHeight: number, preferredHeight: number | null, motionEditor = false) {
  const available = Math.max(0, totalHeight - RESIZER_SIZE);
  // On short screens, let both panes share the available height.
  const min = Math.min(MIN_STACKED_VIEWER_HEIGHT, Math.floor(available * 0.35));
  const max = available - Math.min(MIN_STACKED_CHAT_HEIGHT, Math.floor(available * 0.58));
  const defaultHeight = Math.max(available * 0.52, motionEditor ? STACKED_MOTION_EDITOR_HEIGHT : 0);
  const value = Math.max(min, Math.min(max, Math.round(preferredHeight ?? defaultHeight)));
  return { min, max, value };
}

function resourceToArtifactPatch(
  item: SuperAgentResourceAttachment,
): Partial<SuperAgentArtifact> | null {
  if (item.kind === 'design-project') {
    return {
      id: `design:${item.id}`,
      kind: 'design-project',
      title: item.title,
      subtitle: item.subtitle,
      projectId: item.id,
      scenario: item.scenario,
      entry: 'index.html',
      url: item.previewUrl || designRoutes.raw(item.id, 'index.html'),
    };
  }
  if (item.kind === 'motion-project') {
    return {
      id: `motion:${item.id}`,
      kind: 'motion-project',
      title: item.title,
      subtitle: item.subtitle || 'Motion Studio',
      projectId: item.id,
    };
  }
  if (item.kind === 'asset' && item.versionId) {
    const kind = assetKindForModality[item.modality ?? 'image'];
    const url = assetMediaUrl(item.id, item.versionId);
    return {
      id: `asset:${item.id}:${item.versionId}`,
      kind,
      title: item.title,
      subtitle: item.subtitle,
      assetId: item.id,
      versionId: item.versionId,
      url,
      downloadUrl: `${url}?download=1`,
    };
  }
  if (item.kind === 'brand-kit') {
    return {
      id: `brand:${item.id}`,
      kind: 'brand-kit',
      title: item.title,
      subtitle: item.subtitle,
      kitId: item.id,
    };
  }
  if (item.kind === 'game-project') {
    return {
      id: `game:${item.id}`,
      kind: 'game-project',
      title: item.title,
      subtitle: item.subtitle || 'Game Studio',
      playableAd: item.playableAd,
      projectId: item.id,
      url: `/motion-api/games/${encodeURIComponent(item.id)}/play/index.html`,
    };
  }
  if (item.kind === 'file' && (item.filePath || item.rootKey === 'upload')) {
    const uploadId = item.rootKey === 'upload' ? item.id : undefined;
    const url = uploadId ? `${SUPER_AGENT_API}/uploads/${encodeURIComponent(uploadId)}` : item.previewUrl;
    return {
      id: `file:${item.id}`,
      kind: 'workspace-file',
      title: item.title,
      subtitle: item.filePath || item.subtitle,
      ...(uploadId ? { projectId: uploadId } : {}),
      ...(item.filePath ? { filePath: item.filePath } : {}),
      ...(item.rootKey ? { rootKey: item.rootKey } : {}),
      ...(typeof item.sizeBytes === 'number' ? { sizeBytes: item.sizeBytes } : {}),
      ...(item.mimeType ? { mimeType: item.mimeType } : {}),
      ...(url ? { url, downloadUrl: `${url}${url.includes('?') ? '&' : '?'}download=1` } : {}),
    };
  }
  return null;
}

function artifactToResourceAttachment(artifact: SuperAgentArtifact): SuperAgentResourceAttachment | null {
  if (artifact.kind === 'workspace-file') {
    return {
      id: artifact.id.startsWith('file:') ? artifact.id.slice('file:'.length) : artifact.id,
      kind: 'file',
      title: artifact.title,
      subtitle: artifact.subtitle || artifact.filePath,
      filePath: artifact.filePath,
      rootKey: artifact.rootKey,
      artifactId: artifact.id,
      sizeBytes: artifact.sizeBytes,
      mimeType: artifact.mimeType,
      previewUrl: artifact.url,
    };
  }
  if (isMediaArtifact(artifact.kind)) return mediaArtifactAttachment(artifact);
  if (artifact.kind === 'brand-kit' && artifact.kitId) {
    return {
      id: artifact.kitId,
      kind: 'brand-kit',
      title: artifact.title,
      subtitle: artifact.subtitle,
    };
  }
  if (artifact.kind === 'design-project' && artifact.projectId) {
    return {
      id: artifact.projectId,
      kind: 'design-project',
      title: artifact.title,
      subtitle: artifact.subtitle,
      scenario: artifact.scenario,
      previewUrl: artifact.url,
    };
  }
  if (artifact.kind === 'motion-project' && artifact.projectId) {
    return {
      id: artifact.projectId,
      kind: 'motion-project',
      title: artifact.title,
      subtitle: artifact.subtitle,
    };
  }
  if (artifact.kind === 'game-project' && artifact.projectId) {
    return {
      id: artifact.projectId,
      kind: 'game-project',
      title: artifact.title,
      subtitle: artifact.subtitle,
      playableAd: artifact.playableAd,
    };
  }
  return null;
}

/** A trial opened optimistically before its chat persistence resolved, plus what the player closed meanwhile. */
type PendingTrialPresentation = { seq: number; closedTab: boolean; closedViewer: boolean };

/**
 * Reads and clears the optimistic trial record for one exact Play attempt. A newer Play on the same
 * game owns its own record, so an older response must not consume or dismiss it.
 */
function takePendingTrial(
  pending: Map<string, PendingTrialPresentation>,
  artifactId: string,
  seq: number,
): PendingTrialPresentation | null {
  const entry = pending.get(artifactId);
  if (!entry || entry.seq !== seq) return null;
  pending.delete(artifactId);
  return entry;
}

export function SuperAgentWorkspace({
  active,
  chatId,
  homeVisit,
  requestedMode = null,
  requestedDesignModule = null,
  requestedGameId = null,
  browseGameTemplates = false,
  isGameStudioRoute,
  onBack,
  onChangeRequestedMode,
  onChatIdChange,
  onOpenDesignProject,
  onOpenMotionProject,
  onOpenMotionEditor,
  motionEditorDisabled = false,
  onStartMotionScenario,
  onOpenGameStudio,
  onPlayCommunityGame,
  onOpenAsset,
  onOpenBrandKit,
  onOpenAgentSettings,
  onOpenModelSettings,
  onOpenProviderSettings,
  onOpenAccountSettings,
  onOpenMcp,
  externalGameRemixSeed = null,
  externalSelectionSeed = null,
}: {
  active: boolean;
  chatId: string | null;
  homeVisit?: number;
  requestedMode?: SuperAgentCreationModeId | null;
  requestedDesignModule?: SuperAgentDesignModuleId | null;
  requestedGameId?: string | null;
  browseGameTemplates?: boolean;
  isGameStudioRoute?: boolean;
  onBack?: () => void;
  onChangeRequestedMode?: (mode: SuperAgentCreationModeId | null, designModule?: SuperAgentDesignModuleId | null) => void;
  onChatIdChange: (id: string | null, replace?: boolean, mode?: SuperAgentCreationModeId | null) => void;
  onOpenDesignProject: (projectId: string) => void;
  onOpenMotionProject: (projectId: string) => void;
  onOpenMotionEditor?: () => void;
  motionEditorDisabled?: boolean;
  onStartMotionScenario?: () => void;
  onOpenGameStudio?: (gameId?: string) => void;
  /** Opens a community game on the game templates page (used by "play while you wait"). */
  onPlayCommunityGame?: (gameId: string) => void;
  onOpenAsset: (assetId: string, versionId?: string) => void;
  onOpenBrandKit: (kitId?: string) => void;
  onOpenAgentSettings: () => void;
  onOpenModelSettings?: () => void;
  onOpenProviderSettings?: (provider?: string, entryFrom?: ProviderSetupEntry) => void;
  onOpenAccountSettings?: () => void;
  onOpenMcp: () => void;
  externalGameRemixSeed?: { id: number; game: GameCard } | null;
  externalSelectionSeed?: {
    id: number;
    preferredSelection?: FableAgentSelectionMatch | null;
    targetLabel?: string;
  } | null;
}) {
  const { t, locale } = useI18n();
  const { toasts, showToast, dismissToast } = useToast();
  const { data: agentDir, refresh: refreshAgents } = useLocalAgents();
  const { data: runtimesDir, refresh: refreshRuntimes } = useAgentRuntimes();
  const launchHostAgent = useLaunchHostAgent();
  const agents = agentDir?.agents ?? [];

  const availableRuntimes = useMemo<AgentRuntimeInfo[]>(() => {
    if (runtimesDir?.runtimes) {
      return runtimesDir.runtimes.map(rt =>
        rt.kind === 'local-direct' && agents.length > 0
          ? {
              ...rt,
              agents,
              runnableAgentIds: agents.filter(a => a.installed && a.auth !== 'signed-out').map(a => a.id),
            }
          : rt,
      );
    }
    return [
      {
        id: LOCAL_DIRECT_RUNTIME_ID,
        kind: 'local-direct',
        name: 'This computer',
        status: 'online',
        agents,
        runnableAgentIds: agents.filter(a => a.installed && a.auth !== 'signed-out').map(a => a.id),
      },
    ];
  }, [runtimesDir, agents]);

  const agentTasks = useOptionalAgentTasks();
  const usesGlobalSidebar = Boolean(agentTasks);
  const initialCachedConversations = peekCachedSuperAgentChatList();
  const initialCachedExternalTasks = peekCachedSuperAgentExternalTasks();
  const initialCachedChat = chatId ? peekCachedSuperAgentChat(chatId) ?? null : null;
  const [localConversations, setLocalConversations] = useState<SuperAgentChatSummary[]>(() => initialCachedConversations ?? []);
  const [localExternalTasks, setLocalExternalTasks] = useState(() => initialCachedExternalTasks ?? []);
  const [localLoadingList, setLocalLoadingList] = useState(() => Boolean(active) && !initialCachedConversations);
  const conversations = agentTasks ? agentTasks.conversations : localConversations;
  const externalTasks = agentTasks ? agentTasks.externalTasks : localExternalTasks;
  const setConversations = agentTasks ? agentTasks.updateConversations : setLocalConversations;
  const loadingList = agentTasks ? agentTasks.loading : localLoadingList;
  const [requestedMineGame, setRequestedMineGame] = useState<GameCard | null>(null);
  const [takingOverExternalGame, setTakingOverExternalGame] = useState(false);
  const hasLoadedListRef = useRef(Boolean(initialCachedConversations));
  const lastActivationRefreshRef = useRef(0);
  const [activeChat, setActiveChat] = useState<SuperAgentChat | null>(initialCachedChat);
  const routedChatIdRef = useRef(chatId);
  const catalogComposerRef = useRef<((conversationId: string, prompt: string) => void) | null>(null);
  routedChatIdRef.current = chatId;
  const [loadingChat, setLoadingChat] = useState(() => Boolean(active && chatId && !initialCachedChat));
  const [loadFailed, setLoadFailed] = useState(false);
  const [chatRetry, setChatRetry] = useState(0);
  const [sending, setSending] = useState(false);

  const [resourcesCatalog, setResourcesCatalog] = useState<SuperAgentResourceCatalog | null>(() =>
    peekCachedWorkspaceResources({ limit: 48 }) ?? null,
  );
  const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
  const [draftSeed, setDraftSeed] = useState<{
    id: number;
    text: string;
    hiddenInstructions?: string;
    contextTags?: SuperAgentContextTag[];
    mode?: SuperAgentCreationModeId;
    designModule?: SuperAgentDesignModuleId;
  } | null>(null);
  const [gameTemplateSeed, setGameTemplateSeed] = useState<{ id: number; game: GameCard } | null>(null);
  // The copy the remix panel's "make it mine" just made, so the next prompt edits it in place.
  const [latestRemixedGame, setLatestRemixedGame] = useState<GameCard | null>(null);
  const playedGamesRef = useRef<Map<string, GameCard>>(new Map());
  const handoffSeqRef = useRef(0);
  const appliedExternalRemixIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (!externalGameRemixSeed || appliedExternalRemixIdRef.current === externalGameRemixSeed.id) return;
    appliedExternalRemixIdRef.current = externalGameRemixSeed.id;
    setGameTemplateSeed({
      id: ++handoffSeqRef.current,
      game: externalGameRemixSeed.game,
    });
  }, [externalGameRemixSeed]);
  const [pendingAutoSends, setPendingAutoSends] = useState<{ id: number; payload: SuperAgentHandoffPayload }[]>([]);
  const pendingAutoSend = pendingAutoSends[0];
  const dispatchedHandoffIdsRef = useRef<Set<number>>(new Set());

  const [selection, setSelection] = useState<AgentSelection>({
    engine: 'antigravity',
    model: 'default',
    reasoning: 'default',
  });
  const userPickedEngineRef = useRef(false);
  const appliedExternalSelectionIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (!externalSelectionSeed || appliedExternalSelectionIdRef.current === externalSelectionSeed.id) return;
    const resolved = externalSelectionSeed.preferredSelection ?? resolveFableAgentSelection(agents);
    if (!resolved) {
      if (!agentDir) return;
      appliedExternalSelectionIdRef.current = externalSelectionSeed.id;
      const target = externalSelectionSeed.targetLabel ?? 'Claude Fable 5.2';
      showToast(t('Choose or configure {target} in the model picker below.', { target }), 'info', 'feedback');
      return;
    }
    appliedExternalSelectionIdRef.current = externalSelectionSeed.id;
    userPickedEngineRef.current = true;
    setSelection(prev => ({
      ...prev,
      engine: resolved.engine,
      model: resolved.model,
      reasoning: 'default',
    }));
    const target = externalSelectionSeed.targetLabel ?? 'Claude Fable 5.2';
    showToast(
      resolved.exactFable
        ? t('Switched model to {model}', { model: resolved.label })
        : t('Switched to {agent} for {target}', { agent: resolved.label, target }),
      'info',
      'feedback',
    );
  }, [externalSelectionSeed, agentDir, agents, showToast, t]);
  const preflightCheckedRef = useRef(false);
  const [permissionMode, setPermissionMode] = useState<SuperAgentPermissionMode>(() => savedPermissionMode());
  const [followUpBehavior] = useFollowUpBehavior();

  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 900px)').matches
      : false,
  );
  const [{ width: containerWidth, height: containerHeight }, setContainerSize] = useState({ width: 0, height: 0 });
  const [sidebarOpen, setSidebarOpen] = useState(!narrow);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerExpanded, setViewerExpanded] = useState(false);
  const previousHomeVisit = useRef(homeVisit);
  useEffect(() => {
    if (previousHomeVisit.current === homeVisit) return;
    previousHomeVisit.current = homeVisit;
    setDraftSeed(null);
    setViewerOpen(false);
    setViewerExpanded(false);
  }, [homeVisit]);
  // Clear a one-shot mode seed once the route owns that mode so later Browser Back to `/agent` resets to CreationHome.
  useEffect(() => {
    if (draftSeed?.mode && requestedMode === draftSeed.mode) {
      setDraftSeed(null);
    }
  }, [draftSeed, requestedMode]);
  const viewerPaneId = useId();
  const [viewerWidth, setViewerWidth] = useState<number | null>(null);
  const [viewerHeight, setViewerHeight] = useState<number | null>(null);
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>(NEW_VIEWER_TAB_ID);
  const [automaticallyOpenedMotionId, setAutomaticallyOpenedMotionId] = useState<string | null>(null);
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const [previewArtifacts, setPreviewArtifacts] = useState<SuperAgentArtifact[]>([]);
  const previewArtifactsRef = useRef<SuperAgentArtifact[]>([]);
  previewArtifactsRef.current = previewArtifacts;
  const previewArtifactIdsRef = useRef<Set<string>>(new Set());
  const localPreviewArtifactIds = useMemo(
    () => new Set(previewArtifacts.map(item => item.id)),
    [previewArtifacts],
  );
  const activeChatRunning = activeChat?.state === 'running' || activeChat?.state === 'waiting';
  const previewBrowserSessionIdRef = useRef(
    `preview-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, ''),
  );
  const releasePreviewWebTabs = useCallback((items: readonly SuperAgentArtifact[]) => {
    for (const item of items) {
      if (item.kind === 'web') {
        void closeSuperAgentBrowserTab(null, safeBrowserTabId(item.id), previewBrowserSessionIdRef.current);
      }
      if (item.kind === 'game-project') {
        closeGamePublishIfActive(item.id);
      }
    }
  }, []);
  useEffect(() => () => {
    releasePreviewWebTabs(previewArtifactsRef.current);
  }, [releasePreviewWebTabs]);
  /** Clears the viewer when no chat is on screen any more: releases preview tabs, closes publish sessions, resets tabs. */
  const resetViewerState = useCallback((publishArtifactIds: readonly string[]) => {
    releasePreviewWebTabs(previewArtifactsRef.current);
    for (const id of publishArtifactIds) closeGamePublishIfActive(id);
    previewArtifactIdsRef.current.clear();
    setPreviewArtifacts([]);
    setOpenTabIds([]);
    setActiveTabId(NEW_VIEWER_TAB_ID);
    setAutomaticallyOpenedMotionId(null);
    setViewerOpen(false);
    setViewerExpanded(false);
    lastArtifactStateRef.current = { chatId: null, sig: '', artifactIds: [], presentedById: {} };
  }, [releasePreviewWebTabs]);
  const chatArtifacts = useMemo(() => {
    const result = presentChatArtifacts(activeChat?.artifacts ?? []);
    if (result.artifacts.some(item => item.kind === 'model-catalog')) {
      result.artifacts = result.artifacts.map(item => item.kind === 'model-catalog' && ['3D model catalog', 'Game asset catalog', 'Free 3D models'].includes(item.title)
        ? { ...item, title: t('Game asset catalog') } : item);
    }
    return result;
  }, [activeChat?.artifacts, t]);
  const presentedChat = useMemo(() => activeChat && chatArtifacts.artifacts !== activeChat.artifacts
    ? { ...activeChat, artifacts: chatArtifacts.artifacts }
    : activeChat, [activeChat, chatArtifacts]);
  // A publish run started from a standalone preview hands off to a new conversation created with the game in it. Once
  // that conversation really holds the game (not merely shows it as a preview), keep the run there so later Agent
  // handoffs reuse it instead of creating another conversation.
  useEffect(() => {
    const id = activeChat?.id;
    if (!id) return;
    for (const artifact of chatArtifacts.artifacts) {
      if (artifact.kind !== 'game-project') continue;
      bindGamePublishChatIfUnbound(artifact.id, id);
    }
  }, [activeChat?.id, chatArtifacts.artifacts]);
  const viewerArtifacts = useMemo(() => {
    if (!previewArtifacts.length) return chatArtifacts.artifacts;
    const existingIds = new Set(chatArtifacts.artifacts.map(item => item.id));
    const extras = previewArtifacts.filter(item => !existingIds.has(item.id));
    return extras.length ? [...chatArtifacts.artifacts, ...extras] : chatArtifacts.artifacts;
  }, [chatArtifacts.artifacts, previewArtifacts]);
  const viewerArtifactsRef = useRef<SuperAgentArtifact[]>(viewerArtifacts);
  viewerArtifactsRef.current = viewerArtifacts;
  const [inlineLightbox, setInlineLightbox] = useState<{
    artifactId: string;
    siblings: SuperAgentArtifact[];
  } | null>(null);
  useEffect(() => {
    setInlineLightbox(null);
  }, [chatId, active]);
  const [pendingDeployArtifactId, setPendingDeployArtifactId] = useState<string | null>(null);
  const [pendingCodeFile, setPendingCodeFile] = useState<{ artifactId: string; filePath: string; seq: number } | null>(null);
  const handledRequestedGameRef = useRef<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const sidebarDockedRef = useRef(true);
  const dragStartRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const heightDragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const lastArtifactStateRef = useRef<{
    chatId: string | null;
    activeId?: string;
    sig: string;
    artifactIds: string[];
    presentedById: Record<string, number>;
  }>({
    chatId: null,
    sig: '',
    artifactIds: [],
    presentedById: {},
  });
  const prevBusyRef = useRef(false);
  const viewedPresentations = useRef(new Map<string, string>());

  useEffect(() => {
    if (!active || !activeChat || activeChat.id !== chatId) return;
    const explicitIds = presentedAssetIds(activeChat);
    const latest = activeChat.artifacts.find(artifact => artifact.id === activeChat.activeArtifactId);
    if (!latest?.assetPresentationAt || !explicitIds.has(latest.id)) return;
    const key = `motion.super-agent.viewed-presentation.${activeChat.id}`;
    const receipt = `${latest.id}:${latest.assetPresentationAt}`;
    let seen = viewedPresentations.current.get(key);
    try { seen ??= sessionStorage.getItem(key) ?? undefined; } catch { /* In-memory tracking remains available. */ }
    if (seen === receipt) return;
    viewedPresentations.current.set(key, receipt);
    try { sessionStorage.setItem(key, receipt); } catch { /* Storage can be disabled. */ }
    setOpenTabIds(current => current.includes(latest.id) ? current : [...current, latest.id]);
    setActiveTabId(latest.id);
    setViewerOpen(true);
  }, [active, activeChat, chatId]);

  const currentViewerArtifact = useMemo(
    () => (activeTabId !== NEW_VIEWER_TAB_ID ? viewerArtifacts.find(item => item.id === activeTabId) ?? null : null),
    [activeTabId, viewerArtifacts],
  );
  const hasOpenGameTab = useMemo(
    () => openTabIds.some(id => viewerArtifacts.find(item => item.id === id)?.kind === 'game-project'),
    [openTabIds, viewerArtifacts],
  );
  const viewerStudioMode: 'default' | 'game' =
    requestedMode === 'game'
    || activeChat?.intent === 'game'
    || currentViewerArtifact?.kind === 'game-project'
    || hasOpenGameTab
      ? 'game'
      : 'default';
  const isStageViewerActive = Boolean(
    viewerOpen
    && (
      viewerStudioMode === 'game'
      || (
        currentViewerArtifact
        && (
          currentViewerArtifact.kind === 'game-project'
          || currentViewerArtifact.kind === 'design-project'
          || currentViewerArtifact.kind === 'motion-project'
          || currentViewerArtifact.kind === 'motion-export'
          || currentViewerArtifact.kind === 'asset-video'
          || currentViewerArtifact.kind === 'asset-3d'
        )
      )
    ),
  );

  const sidebarAsDrawer = narrow || (
    viewerOpen
    && !viewerExpanded
    && containerWidth > 0
    && containerWidth < (isStageViewerActive ? COMPACT_STAGE_THREE_PANE_WIDTH : COMPACT_THREE_PANE_WIDTH)
  );
  const sidebarDocked = !usesGlobalSidebar && !sidebarAsDrawer && sidebarOpen;
  sidebarDockedRef.current = sidebarDocked;

  const prevSidebarAsDrawerRef = useRef(sidebarAsDrawer);
  useEffect(() => {
    if (sidebarAsDrawer && !prevSidebarAsDrawerRef.current) {
      setSidebarOpen(false);
    }
    prevSidebarAsDrawerRef.current = sidebarAsDrawer;
  }, [sidebarAsDrawer]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 900px)');
    const sync = () => {
      setNarrow(mq.matches);
      if (mq.matches) setSidebarOpen(false);
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let frame: number | null = null;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width > 0) {
        setContainerSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
      }
    };
    const scheduleMeasure = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        measure();
      });
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleMeasure) : null;
    observer?.observe(el);
    window.addEventListener('resize', scheduleMeasure);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [active]);

  // Proactively run pre-flight connection check for installed Local Agents when Super Agent activates.
  useEffect(() => {
    if (!active || !agentDir || preflightCheckedRef.current) return;
    const hasUncheckedInstalled = agents.some(item => item.installed && !item.checkedAt && !item.connectedAt);
    if (!hasUncheckedInstalled) return;
    preflightCheckedRef.current = true;
    void gatewayRequest('settings/agents/check', 'POST', {})
      .then(() => notifyAgentsChanged())
      .catch(() => { /* keep initial directory if pre-flight check is unavailable */ });
  }, [active, agentDir, agents]);

  // Sync engine/model selection with Settings → Local Agents default (both on initial load and after user changes it)
  const engineInitialized = useRef(false);
  const lastDefaultKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!agentDir || !agents.length) return;
    const def = agentDir.default;
    const nextKey = def ? `${def.agent}:${def.model || 'default'}:${def.reasoning || 'default'}` : '__none__';
    const prevKey = lastDefaultKeyRef.current;
    const defaultChangedByUser = prevKey !== null && nextKey !== prevKey;
    lastDefaultKeyRef.current = nextKey;

    if (def && agents.some(item => item.id === def.agent && item.installed && item.auth !== 'signed-out')) {
      const canAdopt = defaultChangedByUser
        || (!userPickedEngineRef.current && (prevKey === null || !activeChat || activeChat.messages.length === 0));
      const busy = activeChat?.state === 'running' || activeChat?.state === 'waiting';
      if (canAdopt && !busy) {
        engineInitialized.current = true;
        setSelection({
          engine: def.agent,
          model: def.model?.trim() ? def.model : 'default',
          reasoning: def.reasoning?.trim() ? def.reasoning : 'default',
        });
        return;
      }
    }
    if (userPickedEngineRef.current || activeChat) return;
    // Pick right away so a manual send never uses the initial engine; re-pick once the launching app is known.
    const preferred = pickDefaultAgent(agents, null, launchHostAgent ?? null)?.agent;
    if (preferred) {
      engineInitialized.current = true;
      setSelection(prev => (
        prev.engine === preferred.id && prev.model === 'default' && prev.reasoning === 'default'
          ? prev
          : {
              engine: preferred.id,
              model: 'default',
              reasoning: 'default',
            }
      ));
    }
  }, [agentDir, agents, activeChat, launchHostAgent]);

  const refreshResources = useCallback(() => {
    void fetchWorkspaceResources({ limit: 48 })
      .then(setResourcesCatalog)
      .catch(() => { /* keep previous counts */ });
  }, []);

  const refreshGlobalConversations = agentTasks?.refresh;
  const setGlobalViewedChat = agentTasks?.setViewedChat;

  const refreshConversations = useCallback(() => {
    if (refreshGlobalConversations) {
      refreshGlobalConversations();
      return;
    }
    if (!hasLoadedListRef.current) setLocalLoadingList(true);
    void listSuperAgentChats()
      .then(result => {
        hasLoadedListRef.current = true;
        setLocalConversations(Array.isArray(result?.conversations) ? result.conversations : []);
        setLocalExternalTasks(Array.isArray(result?.externalTasks) ? result.externalTasks : []);
      })
      .catch(() => { /* non-blocking sidebar refresh */ })
      .finally(() => setLocalLoadingList(false));
  }, [refreshGlobalConversations]);

  useBackgroundTasksPolling(conversations, chatId, setConversations, !usesGlobalSidebar && active);

  useEffect(() => {
    if (!runtimesDir) return;
    // Use the merged view so the local machine's runnable Agents match the Agent directory.
    const online = availableRuntimes.filter(item => item.status === 'online');
    if (!online.length) return;
    const busy = activeChat?.state === 'running' || activeChat?.state === 'waiting';
    if (busy) return;

    // A manual pick stays; otherwise the saved default, then the launching app's Agent.
    const engineFor = (runtime: AgentRuntimeInfo) => effectiveEngineForRuntime(
      runtime, selection.engine, agents, agentDir?.default ?? null, launchHostAgent ?? null, userPickedEngineRef.current,
    );

    const current = selection.runtimeId ? online.find(item => item.id === selection.runtimeId) : undefined;
    if (current) {
      // A Bridge or hosted runtime chosen before the launching app was known still follows it for a new conversation.
      if (current.kind === 'local-direct' || activeChat || launchHostAgent === undefined) return;
      // The Agent-directory pick may be a local Agent this runtime cannot run; fall back to one it can.
      const corrected = engineFor(current);
      if (corrected && corrected !== selection.engine) {
        setSelection({ runtimeId: current.id, engine: corrected, model: 'default', reasoning: 'default' });
      }
      return;
    }

    const preferred =
      (runtimesDir.defaultRuntimeId && online.find(item => item.id === runtimesDir.defaultRuntimeId))
      ?? (!runtimesDir.localDirectAvailable ? online.find(item => item.runnableAgentIds.length > 0) ?? online[0] : undefined);
    if (!preferred) return;

    const firstEngine = engineFor(preferred) ?? selection.engine;
    setSelection({
      runtimeId: preferred.id,
      engine: firstEngine,
      model: 'default',
      reasoning: 'default',
    });
  }, [runtimesDir, availableRuntimes, activeChat, selection.runtimeId, selection.engine, launchHostAgent, agentDir, agents]);

  useEffect(() => {
    if (!active) {
      for (const item of toasts) {
        if (!item.action) dismissToast(item.id);
      }
      return;
    }
    const now = Date.now();
    const stale = lastActivationRefreshRef.current === 0 || now - lastActivationRefreshRef.current > 15_000;
    refreshConversations();
    if (stale) {
      lastActivationRefreshRef.current = now;
      refreshResources();
      refreshAgents();
      refreshRuntimes();
    }
  }, [active, refreshConversations, refreshResources, refreshAgents, refreshRuntimes]);

  // Apply chat snapshot and sync tabs / agent choices. `presentation` carries what the player closed
  // while a trial's persistence was still in flight, so this snapshot does not undo that dismissal.
  const upsertGlobalConversation = agentTasks?.upsertConversation;

  const applyChatSnapshot = useCallback((
    next: SuperAgentChat,
    isInitialLoad = false,
    presentation?: { closedTabIds?: ReadonlySet<string>; closedViewerIds?: ReadonlySet<string> },
  ) => {
    if (!isInitialLoad && routedChatIdRef.current && next.id !== routedChatIdRef.current) return;
    seedCachedSuperAgentChat(next);
    setActiveChat(next);
    if (upsertGlobalConversation) {
      upsertGlobalConversation(next);
    } else {
      setConversations(prev => upsertChatSummary(prev, next));
    }
    setPermissionMode(next.permissionMode);

    if (isInitialLoad && next.messages.length > 0) {
      setSelection({
        ...(next.runtimeId ? { runtimeId: next.runtimeId } : {}),
        engine: next.engine,
        model: next.model || 'default',
        reasoning: next.reasoning || 'default',
      });
    }

    const { artifacts, replaced } = presentChatArtifacts(next.artifacts);
    const activeId = next.activeArtifactId
      ? replaced.get(next.activeArtifactId) ?? next.activeArtifactId
      : undefined;
    const allIds = artifacts.map(item => item.id);
    const presentedById: Record<string, number> = {};
    for (const item of artifacts) {
      if (typeof item.presentedAt === 'number') {
        presentedById[item.id] = item.presentedAt;
      }
    }
    const sig = artifacts
      .map(item => `${item.id}:${item.revision ?? ''}:${item.presentedAt ?? item.updatedAt}`)
      .join('|');
    const prev = lastArtifactStateRef.current;
    const chatSwitched = prev.chatId !== next.id;
    const switchedBetweenChats = prev.chatId !== null && prev.chatId !== next.id;

    if (switchedBetweenChats) {
      releasePreviewWebTabs(previewArtifactsRef.current);
      for (const prevId of prev.artifactIds) {
        closeGamePublishIfActive(prevId);
      }
      previewArtifactIdsRef.current.clear();
      setPreviewArtifacts([]);
    }

    if (chatSwitched) {
      setAutomaticallyOpenedMotionId(null);
      lastArtifactStateRef.current = {
        chatId: next.id,
        activeId,
        sig,
        artifactIds: allIds,
        presentedById,
      };
      const localIds = switchedBetweenChats
        ? []
        : [...previewArtifactIdsRef.current].filter(id => !allIds.includes(id));
      const mergedOpenIds = [...allIds, ...localIds];
      setOpenTabIds(mergedOpenIds);
      const initialActive = activeId && allIds.includes(activeId)
        ? activeId
        : allIds.at(-1) ?? localIds.at(-1) ?? NEW_VIEWER_TAB_ID;
      setActiveTabId(current => (!switchedBetweenChats && previewArtifactIdsRef.current.has(current) ? current : initialActive));
    } else if (sig !== prev.sig || activeId !== prev.activeId) {
      // A tab the player closed mid-persistence is not a new tab to add.
      const newIds = allIds.filter(id => !prev.artifactIds.includes(id) && !presentation?.closedTabIds?.has(id));
      const activePresentedAt = activeId ? presentedById[activeId] : undefined;
      const prevActivePresentedAt = activeId ? (prev.presentedById[activeId] ?? 0) : 0;
      const activeRePresented = activePresentedAt !== undefined && activePresentedAt > prevActivePresentedAt;
      const activeChanged = Boolean(activeId && activeId !== prev.activeId);
      const activeArtifact = artifacts.find(item => item.id === activeId);
      const dismissalRespected = Boolean(
        activeId && (presentation?.closedTabIds?.has(activeId) || presentation?.closedViewerIds?.has(activeId)),
      );
      const shouldPresent = !dismissalRespected && activeArtifact && !isMediaArtifact(activeArtifact.kind) && activeArtifact.kind !== 'workspace-file' && (
        activeRePresented
        || activeChanged
        || (activeId ? newIds.includes(activeId) : false)
      );
      lastArtifactStateRef.current = {
        chatId: next.id,
        activeId,
        sig,
        artifactIds: allIds,
        presentedById,
      };
      setOpenTabIds(current => {
        const merged = [...new Set(current.map(id => replaced.get(id) ?? id))]
          .filter(id => allIds.includes(id) || previewArtifactIdsRef.current.has(id));
        for (const id of newIds) {
          if (!merged.includes(id)) merged.push(id);
        }
        if (shouldPresent && activeId && allIds.includes(activeId) && !merged.includes(activeId)) {
          merged.push(activeId);
        }
        return merged;
      });
      if (shouldPresent && activeId) {
        setAutomaticallyOpenedMotionId(
          activeArtifact.kind === 'motion-project' && (activeRePresented || newIds.includes(activeId)) ? activeId : null,
        );
        setActiveTabId(activeId);
        setViewerOpen(true);
      } else if (replaced.size) {
        setActiveTabId(current => replaced.get(current) ?? current);
      }
    }

    const busy = next.state === 'running' || next.state === 'waiting';
    if (prevBusyRef.current && !busy) {
      refreshResources();
    }
    prevBusyRef.current = busy;
  }, [refreshResources, setConversations, upsertGlobalConversation]);

  const backgroundActiveChatId = !active && activeChat && (activeChat.state === 'running' || activeChat.state === 'waiting')
    ? activeChat.id
    : null;
  const subscribedChatId = active ? chatId : backgroundActiveChatId;

  // Load selected chat & keep SSE alive while active or while a task is running in the background
  useEffect(() => {
    if (!active && !subscribedChatId) return;
    if (active && !subscribedChatId) {
      setActiveChat(null);
      setLoadingChat(false);
      setLoadFailed(false);
      if (lastArtifactStateRef.current.chatId !== null) {
        resetViewerState(lastArtifactStateRef.current.artifactIds);
      }
      return;
    }
    if (!subscribedChatId) return;

    let cancelled = false;
    const targetId = subscribedChatId;
    let lastSnapshotAt = 0;
    const acceptSnapshot = (snapshot: SuperAgentChat, initial = false) => {
      if (cancelled || snapshot.id !== targetId || snapshot.updatedAt < lastSnapshotAt) return;
      lastSnapshotAt = snapshot.updatedAt;
      applyChatSnapshot(snapshot, initial);
    };
    if (active) {
      const cached = chatRetry === 0 ? peekCachedSuperAgentChat(targetId) : undefined;
      if (cached) {
        acceptSnapshot(cached, true);
        setLoadingChat(false);
      } else {
        setLoadingChat(true);
      }
      setLoadFailed(false);
      void getSuperAgentChat(targetId, { fresh: true })
        .then(result => {
          if (result.conversation !== cached) acceptSnapshot(result.conversation, true);
        })
        .catch(() => {
          if (!cancelled && !cached) setLoadFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoadingChat(false);
        });
    }

    let resyncTimer: number | null = null;
    const resyncChat = () => {
      if (cancelled) return;
      void getSuperAgentChat(targetId, { fresh: true })
        .then(result => {
          acceptSnapshot(result.conversation);
        })
        .catch(() => { /* keep last known state while offline */ });
    };
    const scheduleResync = () => {
      if (cancelled || resyncTimer !== null) return;
      resyncTimer = window.setTimeout(() => {
        resyncTimer = null;
        resyncChat();
      }, 1500);
    };
    const onVisibilityChange = () => {
      if (!document.hidden) {
        resyncChat();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const unsubscribe = subscribeSuperAgentChat(
      targetId,
      next => {
        if (resyncTimer !== null) {
          window.clearTimeout(resyncTimer);
          resyncTimer = null;
        }
        acceptSnapshot(next);
      },
      scheduleResync,
    );

    return () => {
      cancelled = true;
      if (resyncTimer !== null) window.clearTimeout(resyncTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribe();
    };
  }, [active, subscribedChatId, chatRetry, applyChatSnapshot, resetViewerState]);

  useEffect(() => {
    if (viewerOpen || (activeChat?.artifacts.length ?? 0) > 0) {
      void ArtifactBrowserPane.preload().catch(() => {});
    }
  }, [viewerOpen, activeChat?.artifacts.length]);

  const applyPendingHandoff = useCallback(() => {
    if (!active) return;
    const payload = consumeSuperAgentHandoff();
    if (!payload) return;
    const seq = ++handoffSeqRef.current;
    if (payload.existingChatId) {
      // A publish panel opened outside its conversation (a standalone preview): go there first.
      if (payload.existingChatId !== chatId) {
        if (payload.openExistingChat) {
          holdSuperAgentHandoff(payload);
          onChatIdChange(payload.existingChatId);
        }
        return;
      }
      if (payload.autoSend) setPendingAutoSends(current => [...current, { id: seq, payload }]);
      return;
    }
    const mergedAttachments = (() => {
      const next: SuperAgentResourceAttachment[] = payload.newChat === false ? [...attachments] : [];
      for (const att of payload.attachments ?? []) {
        if (!next.some(existing => resourceKey(existing) === resourceKey(att))) {
          next.push(att);
        }
      }
      return next.slice(0, 30);
    })();

    setAttachments(mergedAttachments);

    if (payload.autoSend) {
      setPendingAutoSends(current => [
        ...current.filter(entry => entry.payload.existingChatId),
        { id: seq, payload: { ...payload, attachments: mergedAttachments } },
      ]);
      return;
    }

    if (payload.newChat !== false && !payload.initialArtifact) {
      setActiveChat(null);
      setViewerOpen(false);
    }

    setDraftSeed({
      id: seq,
      text: payload.prompt,
      ...(payload.hiddenInstructions ? { hiddenInstructions: payload.hiddenInstructions } : {}),
      ...(payload.contextTags?.length ? { contextTags: payload.contextTags } : {}),
      mode: payload.mode,
      ...(payload.designModule ? { designModule: payload.designModule } : {}),
    });

    if (payload.initialArtifact) {
      const intent = modeChatIntent(payload.mode);
      void createSuperAgentChat({
        ...(selection.runtimeId ? { runtimeId: selection.runtimeId } : {}),
        engine: selection.engine,
        model: selection.model !== 'default' ? selection.model : undefined,
        permissionMode,
        ...(intent ? { intent } : {}),
        ...(payload.title ? { title: payload.title } : {}),
        initialArtifact: payload.initialArtifact,
      })
        .then(created => {
          applyChatSnapshot(created.conversation, true);
          if (created.conversation.artifacts.length > 0) setViewerOpen(true);
          onChatIdChange(created.conversation.id, true);
        })
        .catch(() => { /* composer still holds draft + attachments */ });
    }

    if (payload.prompt.trim() || payload.mode || mergedAttachments.length > 0 || payload.initialArtifact) {
      showToast(t('Loaded into Super Agent'), 'info', 'feedback');
    }
  }, [active, chatId, attachments, selection.runtimeId, selection.engine, selection.model, permissionMode, applyChatSnapshot, onChatIdChange, showToast, t]);

  // `/agent?prompt=…` (from an external Agent or a share page): queue it as a
  // new-chat handoff, prefilled but not sent, and drop it from the address bar.
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const link = readSuperAgentPromptLink(window.location.search);
    if (!link) return;
    window.history.replaceState(window.history.state, '', withoutSuperAgentPromptLink(window.location.href));
    // A prompt link always starts a new chat: leave any routed conversation first
    // so its in-flight load is cancelled and cannot reclaim the composer.
    if (chatId) onChatIdChange(null, true, link.mode ?? null);
    queueSuperAgentHandoff(link);
  }, [active, chatId, onChatIdChange]);
  useEffect(() => {
    applyPendingHandoff();
    return subscribeSuperAgentHandoff(applyPendingHandoff);
  }, [applyPendingHandoff]);

  const ensureChatCreated = useCallback(async (init?: {
    intent?: SuperAgentIntent;
    title?: string;
    initialArtifact?: Partial<SuperAgentArtifact>;
  }): Promise<SuperAgentChat> => {
    if (activeChat) {
      if (init?.initialArtifact && !activeChat.artifacts.some(a => a.id === init.initialArtifact!.id)) {
        try {
          const res = await updateSuperAgentChat(activeChat.id, { addArtifact: init.initialArtifact });
          applyChatSnapshot(res.conversation, false);
          setViewerOpen(true);
          return res.conversation;
        } catch { /* fall through and return activeChat */ }
      }
      return activeChat;
    }
    const created = await createSuperAgentChat({
      ...(selection.runtimeId ? { runtimeId: selection.runtimeId } : {}),
      engine: selection.engine,
      model: selection.model !== 'default' ? selection.model : undefined,
      permissionMode,
      ...(init?.intent ? { intent: init.intent } : {}),
      ...(init?.title ? { title: init.title } : {}),
      ...(init?.initialArtifact ? { initialArtifact: init.initialArtifact } : {}),
    });
    applyChatSnapshot(created.conversation, true);
    if (created.conversation.artifacts.length > 0) setViewerOpen(true);
    onChatIdChange(created.conversation.id, true);
    return created.conversation;
  }, [activeChat, selection.runtimeId, selection.engine, selection.model, permissionMode, applyChatSnapshot, onChatIdChange]);

  const handleCreateConversation = () => {
    resetViewerState((activeChat?.artifacts ?? []).filter(item => item.kind === 'game-project').map(item => item.id));
    setActiveChat(null);
    setPermissionMode(savedPermissionMode());
    setLoadingChat(false);
    setLoadFailed(false);
    setAttachments([]);
    setDraftSeed({ id: ++handoffSeqRef.current, text: '', mode: 'game' });
    if (chatId !== null || requestedMode !== 'game') {
      onChatIdChange(null, false, 'game');
    }
    if (sidebarAsDrawer) setSidebarOpen(false);
  };

  const handleTogglePin = async (id: string, pinned: boolean) => {
    try {
      const updated = await updateSuperAgentChat(id, { pinned });
      setConversations(prev => upsertChatSummary(prev, updated.conversation));
      if (activeChat?.id === id) setActiveChat(updated.conversation);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not update conversation'));
    }
  };

  const handleRename = async (id: string, title: string) => {
    try {
      const updated = await updateSuperAgentChat(id, { title });
      setConversations(prev => upsertChatSummary(prev, updated.conversation));
      if (activeChat?.id === id) setActiveChat(updated.conversation);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not rename conversation'));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      if (activeChat?.id === id) {
        releasePreviewWebTabs(previewArtifactsRef.current);
        for (const item of activeChat.artifacts) {
          if (item.kind === 'web') {
            void closeSuperAgentBrowserTab(id, safeBrowserTabId(item.id));
          }
          if (item.kind === 'game-project') {
            closeGamePublishIfActive(item.id);
          }
        }
      }
      await deleteSuperAgentChat(id);
      unbindGamePublishChatIfActive(id);
      setConversations(prev => prev.filter(item => item.id !== id));
      if (chatId === id) {
        setDraftSeed({ id: ++handoffSeqRef.current, text: '', mode: 'game' });
        onChatIdChange(null, true, 'game');
      }
      showToast(t('Conversation deleted'), 'info', 'feedback');
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not delete conversation'));
    }
  };

  const handleChangePermissionMode = async (nextMode: SuperAgentPermissionMode) => {
    setPermissionMode(nextMode);
    savePermissionMode(nextMode);
    if (!activeChat) return;
    try {
      const updated = await updateSuperAgentChat(activeChat.id, { permissionMode: nextMode });
      setActiveChat(updated.conversation);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not update approval mode'));
    }
  };

  const resumeRequestIds = useRef(new Map<string, string>());
  const handleSend = async (
    text: string,
    meta?: {
      segments?: SuperAgentPromptSegment[];
      hiddenInstructions?: string;
      contextTags?: SuperAgentContextTag[];
      mode?: SuperAgentCreationModeId;
      workingDir?: string;
      overrideAttachments?: SuperAgentResourceAttachment[];
      initialArtifact?: Partial<SuperAgentArtifact>;
      followUpBehavior?: SuperAgentFollowUpMode;
      /** Reuse a caller-owned requestId so retries of the same logical send are deduplicated by the gateway. */
      requestId?: string;
      /** Told which conversation the message goes to (the running one, or the one created for it), before it is sent. */
      onTargetChat?: (chatId: string) => void;
      /** Leave the composer's draft attachments untouched (system-initiated sends such as account resume). */
      keepDraftAttachments?: boolean;
      /** Run this turn on another Agent (recovery after a sign-in failure); the selection follows it. */
      engine?: SuperAgentEngine;
    },
  ): Promise<boolean> => {
    setSending(true);
    try {
      const requestId = meta?.requestId ?? (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `sa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      const outgoingAttachments = meta?.overrideAttachments ?? attachments;
      const turnPayload = {
        requestId,
        text,
        ...(meta?.segments?.length ? { segments: meta.segments } : {}),
        ...(meta?.hiddenInstructions?.trim() ? { hiddenInstructions: meta.hiddenInstructions.trim() } : {}),
        ...(meta?.contextTags?.length ? { contextTags: meta.contextTags } : {}),
        ...(meta?.mode ? { mode: meta.mode } : {}),
        ...(meta?.workingDir ? { workingDir: meta.workingDir } : {}),
        ...(selection.runtimeId ? { runtimeId: selection.runtimeId } : {}),
        engine: meta?.engine ?? selection.engine,
        model: meta?.engine && meta.engine !== selection.engine ? 'default' : selection.model,
        reasoning: meta?.engine && meta.engine !== selection.engine ? 'default' : selection.reasoning,
        permissionMode,
        attachments: outgoingAttachments,
      };
      if (meta?.engine && meta.engine !== selection.engine) {
        userPickedEngineRef.current = true;
        setSelection(prev => ({ ...prev, engine: meta.engine!, model: 'default', reasoning: 'default' }));
      }
      if (activeChat?.state === 'running' && !(activeChat.approvals?.length)) {
        meta?.onTargetChat?.(activeChat.id);
        const effectiveBehavior = meta?.followUpBehavior ?? followUpBehavior;
        if (effectiveBehavior === 'queue') {
          const result = await enqueueSuperAgentMessage(activeChat.id, turnPayload);
          applyChatSnapshot(result.conversation, false);
          if (!meta?.keepDraftAttachments) setAttachments([]);
          showToast(t('Queued for next turn'), 'info', 'feedback');
          return true;
        }
        const result = await startSuperAgentTurn(activeChat.id, {
          ...turnPayload,
          followUpBehavior: 'steer',
        });
        applyChatSnapshot(result.conversation, false);
        if (!meta?.keepDraftAttachments) setAttachments([]);
        return true;
      }
      const targetIntent = modeChatIntent(meta?.mode);
      const target = await ensureChatCreated(
        targetIntent || meta?.initialArtifact
          ? {
              ...(targetIntent ? { intent: targetIntent } : {}),
              ...(meta?.initialArtifact ? { initialArtifact: meta.initialArtifact } : {}),
            }
          : undefined,
      );
      meta?.onTargetChat?.(target.id);
      const result = await startSuperAgentTurn(target.id, turnPayload);
      applyChatSnapshot(result.conversation, false);
      if (!meta?.keepDraftAttachments) setAttachments([]);
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not start Super Agent'));
      return false;
    } finally {
      setSending(false);
    }
  };

  const handleStop = async () => {
    if (!activeChat) return;
    setSending(true);
    try {
      const result = await stopSuperAgentChat(activeChat.id);
      applyChatSnapshot(result.conversation, false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not stop Agent'));
    } finally {
      setSending(false);
    }
  };

  const handleApprove = async (approvalId: string, accepted: boolean, alwaysAllow = false) => {
    if (!activeChat) return;
    setSending(true);
    try {
      const result = await approveSuperAgentAction(activeChat.id, approvalId, accepted, alwaysAllow);
      if (accepted && alwaysAllow) {
        setPermissionMode('auto');
      }
      applyChatSnapshot(result.conversation, false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Approval failed'));
    } finally {
      setSending(false);
    }
  };

  const handleUpdateQueued = async (
    queueId: string,
    patch: {
      text: string;
      segments?: SuperAgentPromptSegment[];
      attachments: SuperAgentResourceAttachment[];
      contextTags?: SuperAgentContextTag[];
      hiddenInstructions?: string;
      mode?: SuperAgentCreationModeId | null;
      workingDir?: string;
    },
  ): Promise<boolean> => {
    if (!activeChat) return false;
    setSending(true);
    try {
      const res = await updateSuperAgentQueuedMessage(activeChat.id, queueId, {
        text: patch.text,
        ...(patch.segments !== undefined ? { segments: patch.segments } : {}),
        attachments: patch.attachments,
        contextTags: patch.contextTags ?? [],
        hiddenInstructions: patch.hiddenInstructions ?? '',
        ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
        ...(patch.workingDir !== undefined ? { workingDir: patch.workingDir } : {}),
        ...(selection.runtimeId ? { runtimeId: selection.runtimeId } : {}),
        engine: selection.engine,
        model: selection.model,
        reasoning: selection.reasoning,
        permissionMode,
      });
      applyChatSnapshot(res.conversation, false);
      showToast(t('Queued message updated'), 'info', 'feedback');
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not update queued message'));
      return false;
    } finally {
      setSending(false);
    }
  };

  const handleDeleteQueued = async (queueId: string) => {
    if (!activeChat) return;
    setSending(true);
    try {
      const res = await deleteSuperAgentQueuedMessage(activeChat.id, queueId);
      applyChatSnapshot(res.conversation, false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not delete queued message'));
    } finally {
      setSending(false);
    }
  };

  const handleSendQueuedNow = async (queueId: string) => {
    if (!activeChat) return;
    setSending(true);
    try {
      const res = await sendSuperAgentQueuedMessageNow(activeChat.id, queueId);
      applyChatSnapshot(res.conversation, false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not send queued message'));
    } finally {
      setSending(false);
    }
  };

  const handleOpenArtifactId = async (requestedId: string) => {
    previewNavigationSeqRef.current += 1;
    const artifactId = chatArtifacts.replaced.get(requestedId) ?? requestedId;
    setAutomaticallyOpenedMotionId(null);
    setOpenTabIds(prev => (prev.includes(artifactId) ? prev : [...prev, artifactId]));
    setActiveTabId(artifactId);
    setViewerOpen(true);
    if (activeChat && activeChat.activeArtifactId !== artifactId && !previewArtifactIdsRef.current.has(artifactId)) {
      void updateSuperAgentChat(activeChat.id, { activeArtifactId: artifactId })
        .then(res => {
          if (res?.conversation && routedChatIdRef.current === res.conversation.id) {
            setActiveChat(current => current?.id === res.conversation.id && current.updatedAt <= res.conversation.updatedAt ? res.conversation : current);
          }
        })
        .catch(() => { /* local tab already focused */ });
    }
  };

  const openModelCatalogItem = async (action: { query?: string } | { id: string }) => {
    const conversation = await ensureChatCreated();
    const endpoint = 'id' in action ? 'acquire' : 'open';
    const { artifact } = await motionApi<{ artifact: SuperAgentArtifact }>(`/model-catalog/${endpoint}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: conversation.id, ...action }),
    });
    if (routedChatIdRef.current !== conversation.id) return;
    setActiveChat(current => current?.id === conversation.id ? {
      ...current, activeArtifactId: artifact.id,
      artifacts: [...current.artifacts.filter(item => item.id !== artifact.id), artifact],
    } : current);
    setOpenTabIds(ids => ids.includes(artifact.id) ? ids : [...ids, artifact.id]);
    setActiveTabId(artifact.id);
    setViewerOpen(true);
    return artifact;
  };

  const previewNavigationSeqRef = useRef(0);

  const registerLocalPreviewArtifact = useCallback((artifact: SuperAgentArtifact) => {
    previewArtifactIdsRef.current.add(artifact.id);
    setPreviewArtifacts(prev => {
      const next = prev.filter(entry => entry.id !== artifact.id);
      next.push(artifact);
      return next;
    });
  }, []);

  const openMediaArtifactInLightbox = useCallback((artifact: SuperAgentArtifact, pool?: readonly SuperAgentArtifact[]) => {
    const source = pool ?? viewerArtifactsRef.current;
    const isAudio = artifact.kind === 'asset-audio';
    const seen = new Set<string>();
    const siblings: SuperAgentArtifact[] = [];
    for (const item of source) {
      if (seen.has(item.id)) continue;
      const sameGroup = isAudio
        ? item.kind === 'asset-audio'
        : (item.kind === 'asset-image' || item.kind === 'asset-3d' || item.kind === 'asset-video');
      if (!sameGroup) continue;
      seen.add(item.id);
      siblings.push(item);
    }
    if (!seen.has(artifact.id)) {
      siblings.unshift(artifact);
    }
    setInlineLightbox({ artifactId: artifact.id, siblings });
  }, []);

  const openLocalPreviewArtifact = useCallback((artifact: SuperAgentArtifact) => {
    previewNavigationSeqRef.current += 1;
    registerLocalPreviewArtifact(artifact);
    setOpenTabIds(prev => (prev.includes(artifact.id) ? prev : [...prev, artifact.id]));
    setActiveTabId(artifact.id);
    setViewerOpen(true);
  }, [registerLocalPreviewArtifact]);

  const openLibraryAssetByRef = useCallback(async (assetId: string, versionId: string, canonicalUrl: string) => {
    const seq = ++previewNavigationSeqRef.current;
    const now = Date.now();
    const presentResolved = (resolved: SuperAgentArtifact) => {
      registerLocalPreviewArtifact(resolved);
      openMediaArtifactInLightbox(resolved, [...viewerArtifactsRef.current, resolved]);
    };
    try {
      const response = await assetRequest<{ asset?: LibraryAsset }>({ action: 'get', assetId });
      if (previewNavigationSeqRef.current !== seq) return;
      const asset = response?.asset;
      if (asset?.modality) {
        const version = asset.versions?.find(entry => entry.id === versionId)
          ?? asset.versions?.find(entry => entry.id === asset.currentVersionId);
        presentResolved({
          id: `asset:${assetId}:${versionId}`,
          kind: assetKindForModality[asset.modality],
          title: asset.name || asset.modality,
          subtitle: version?.model || version?.source || asset.modality,
          assetId,
          versionId,
          url: canonicalUrl,
          downloadUrl: `${canonicalUrl}?download=1`,
          ...(version?.mimeType ? { mimeType: version.mimeType } : {}),
          createdAt: now,
          updatedAt: now,
          presentedAt: now,
        });
        return;
      }
    } catch {
      if (previewNavigationSeqRef.current !== seq) return;
      // Fall back to lightweight HEAD MIME probing below when asset metadata lookup fails.
    }

    const catalogMatch = resourcesCatalog?.items.find(item => item.kind === 'asset' && item.id === assetId);
    if (catalogMatch?.modality) {
      if (previewNavigationSeqRef.current !== seq) return;
      presentResolved({
        id: `asset:${assetId}:${versionId}`,
        kind: assetKindForModality[catalogMatch.modality],
        title: catalogMatch.title,
        subtitle: catalogMatch.subtitle || catalogMatch.modality,
        assetId,
        versionId,
        url: canonicalUrl,
        downloadUrl: `${canonicalUrl}?download=1`,
        createdAt: now,
        updatedAt: now,
        presentedAt: now,
      });
      return;
    }

    try {
      const head = await fetch(canonicalUrl, { method: 'HEAD' });
      if (previewNavigationSeqRef.current !== seq) return;
      const contentType = head.ok ? head.headers.get('content-type') : null;
      const inferredKind = artifactKindFromContentType(contentType);
      if (inferredKind) {
        presentResolved({
          id: `asset:${assetId}:${versionId}`,
          kind: inferredKind,
          title: inferredKind === 'asset-3d' ? t('3D') : inferredKind === 'asset-audio' ? t('Audio') : inferredKind === 'asset-video' ? t('Video') : t('Image'),
          assetId,
          versionId,
          url: canonicalUrl,
          downloadUrl: `${canonicalUrl}?download=1`,
          ...(contentType ? { mimeType: contentType.split(';')[0]?.trim() } : {}),
          createdAt: now,
          updatedAt: now,
          presentedAt: now,
        });
        return;
      }
    } catch {
      // Fall through to toast below instead of opening a raw binary stream inside WebBrowser.
    }

    if (previewNavigationSeqRef.current !== seq) return;
    showToast(t('Could not preview resource'), 'error', 'feedback');
  }, [openMediaArtifactInLightbox, registerLocalPreviewArtifact, resourcesCatalog?.items, showToast, t]);

  const handleOpenFilePath = useCallback((rawPath: string, label?: string, rootKey?: string) => {
    const trimmed = rawPath.trim().replace(/^file:\/\//i, '');
    const hashIdx = trimmed.indexOf('#');
    const cleanPath = (hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed).trim();
    if (!cleanPath) return;

    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const routed = resolveInternalArtifactRoute(cleanPath, viewerArtifacts, currentOrigin);
    if (routed?.kind === 'artifact') {
      const resolvedId = chatArtifacts.replaced.get(routed.artifactId) ?? routed.artifactId;
      const target = viewerArtifacts.find(item => item.id === resolvedId);
      if (target && isMediaArtifact(target.kind)) {
        openMediaArtifactInLightbox(target, viewerArtifacts);
        return;
      }
      void handleOpenArtifactId(routed.artifactId);
      return;
    }
    if (routed?.kind === 'library-asset') {
      void openLibraryAssetByRef(routed.assetId, routed.versionId, routed.canonicalUrl);
      return;
    }
    if (routed?.kind === 'workspace-file') {
      rawPath = routed.path;
      rootKey = routed.rootKey ?? rootKey;
    }
    const targetPath = routed?.kind === 'workspace-file' ? routed.path : cleanPath;

    const id = rootKey ? `file:ref:${rootKey}:${targetPath}` : `file:ref:${targetPath}`;
    const existing = viewerArtifacts.find(item =>
      item.kind === 'workspace-file' && !item.animation && (!rootKey || rootKey === item.rootKey) && (item.filePath === targetPath || item.id === id),
    );
    if (existing) {
      void handleOpenArtifactId(existing.id);
      return;
    }

    const baseName = targetPath.split(/[\\/]/).filter(Boolean).pop() || targetPath;
    const displayTitle = label?.trim() || baseName;
    const isMarkdown = /\.(?:md|markdown|mdx)$/i.test(targetPath);
    const now = Date.now();
    openLocalPreviewArtifact({
      id,
      kind: 'workspace-file',
      title: displayTitle,
      subtitle: targetPath,
      filePath: targetPath,
      rootKey,
      ...(isMarkdown ? { mimeType: 'text/markdown' } : {}),
      createdAt: now,
      updatedAt: now,
      presentedAt: now,
    });
  }, [chatArtifacts.replaced, viewerArtifacts, openLocalPreviewArtifact, openLibraryAssetByRef, openMediaArtifactInLightbox]);

  const handleOpenChangedFile = (file: SuperAgentFileOperation) => {
    if (detectGameAssetPreview(file.path)) {
      handleOpenFilePath(file.path, undefined, file.artifactId);
      return;
    }
    const isInspectable = (a: SuperAgentArtifact) =>
      a.kind === 'game-project' || a.kind === 'design-project' || a.kind === 'motion-project';
    const chatInspectable = activeChat?.artifacts.filter(isInspectable) ?? [];
    const inspectable = chatInspectable.length > 0 ? chatInspectable : viewerArtifacts.filter(isInspectable);
    const targetId =
      (file.artifactId && inspectable.some(a => a.id === file.artifactId) ? file.artifactId : undefined)
      ?? inspectable.find(a => a.id === activeChat?.activeArtifactId)?.id
      ?? inspectable.at(-1)?.id;
    if (!targetId) {
      handleOpenFilePath(file.path);
      return;
    }
    setPendingCodeFile({ artifactId: targetId, filePath: file.path, seq: Date.now() });
    void handleOpenArtifactId(targetId);
  };

  const handleOpenWebUrl = async (url: string) => {
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const routed = resolveInternalArtifactRoute(url, viewerArtifacts, currentOrigin);
    if (routed?.kind === 'artifact') {
      const resolvedId = chatArtifacts.replaced.get(routed.artifactId) ?? routed.artifactId;
      const target = viewerArtifacts.find(item => item.id === resolvedId);
      if (target && isMediaArtifact(target.kind)) {
        openMediaArtifactInLightbox(target, viewerArtifacts);
        return;
      }
      void handleOpenArtifactId(routed.artifactId);
      return;
    }
    if (routed?.kind === 'workspace-file') {
      handleOpenFilePath(routed.path, undefined, routed.rootKey);
      return;
    }
    if (routed?.kind === 'library-asset') {
      await openLibraryAssetByRef(routed.assetId, routed.versionId, routed.canonicalUrl);
      return;
    }
    const trimmed = url.trim();
    const resolvedUrl = trimmed.startsWith('/') && typeof window !== 'undefined'
      ? `${window.location.origin}${trimmed}`
      : trimmed;
    let parsed: URL;
    try {
      parsed = new URL(resolvedUrl);
    } catch {
      showToast(t('Could not open web page'));
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      showToast(t('Could not open web page'));
      return;
    }
    const normalizedUrl = parsed.href;
    const existing = viewerArtifacts.find(item => item.kind === 'web' && item.url === normalizedUrl);
    if (existing) {
      void handleOpenArtifactId(existing.id);
      return;
    }
    const now = Date.now();
    const searchTitle = parsed.pathname === '/search' ? parsed.searchParams.get('q')?.trim() : '';
    openLocalPreviewArtifact({
      id: `web:${now}-${Math.random().toString(36).slice(2, 7)}`,
      kind: 'web',
      title: searchTitle || parsed.hostname || normalizedUrl,
      subtitle: normalizedUrl,
      url: normalizedUrl,
      createdAt: now,
      updatedAt: now,
      presentedAt: now,
    });
  };

  const handleOpenResource = async (item: SuperAgentResourceAttachment) => {
    if (item.kind === 'chat') {
      const targetChatId = item.chatId || item.id;
      if (targetChatId) {
        onChatIdChange(targetChatId);
        if (sidebarAsDrawer) setSidebarOpen(false);
      }
      return;
    }
    if (item.kind === 'browser-annotation') {
      if (item.annotation?.artifactId && viewerArtifacts.some(a => a.id === item.annotation!.artifactId)) {
        void handleOpenArtifactId(item.annotation.artifactId);
        return;
      }
      if (item.annotation?.pageUrl && /^https?:\/\//i.test(item.annotation.pageUrl)) {
        void handleOpenWebUrl(item.annotation.pageUrl);
        return;
      }
    }
    if (item.kind === 'file' && item.artifactId && item.filePath) {
      if (detectGameAssetPreview(item.filePath) && item.rootKey !== 'upload') {
        handleOpenFilePath(item.filePath, item.title, item.rootKey);
        return;
      }
      const projectArtifact = viewerArtifacts.find(a => a.id === item.artifactId);
      if (
        projectArtifact
        && (projectArtifact.kind === 'design-project' || projectArtifact.kind === 'game-project' || projectArtifact.kind === 'motion-project')
      ) {
        setPendingCodeFile({ artifactId: projectArtifact.id, filePath: item.filePath, seq: Date.now() });
        void handleOpenArtifactId(projectArtifact.id);
        return;
      }
    }
    if (item.kind === 'folder') {
      if (item.artifactId && viewerArtifacts.some(a => a.id === item.artifactId)) {
        void handleOpenArtifactId(item.artifactId);
        return;
      }
      if (!attachments.some(existing => resourceKey(existing) === resourceKey(item))) {
        setAttachments(prev => [...prev, item].slice(0, 30));
        showToast(t('Attached "{title}" to prompt', { title: item.filePath || item.title }), 'info', 'feedback');
      } else {
        showToast(`${t('Folder')}: ${item.filePath || item.title}`, 'info', 'feedback');
      }
      return;
    }
    const patch = resourceToArtifactPatch(item);
    if (!patch) {
      if (attachments.some(existing => resourceKey(existing) === resourceKey(item))) {
        showToast(item.subtitle ? `${item.title} · ${item.subtitle}` : item.title, 'info', 'feedback');
      } else {
        setAttachments(prev => [...prev, item].slice(0, 30));
        showToast(t('Attached "{title}" to prompt', { title: item.title }), 'info', 'feedback');
      }
      return;
    }

    const patchId = patch.id || `${patch.kind}:${Date.now()}`;
    const buildLocalArtifact = (): SuperAgentArtifact => {
      const now = Date.now();
      return {
        id: patchId,
        kind: patch.kind!,
        title: patch.title || item.title,
        ...(patch.subtitle ? { subtitle: patch.subtitle } : {}),
        ...(patch.projectId ? { projectId: patch.projectId } : {}),
        ...(patch.scenario ? { scenario: patch.scenario } : {}),
        ...(patch.entry ? { entry: patch.entry } : {}),
        ...(patch.assetId ? { assetId: patch.assetId } : {}),
        ...(patch.versionId ? { versionId: patch.versionId } : {}),
        ...(patch.kitId ? { kitId: patch.kitId } : {}),
        ...(patch.url ? { url: patch.url } : {}),
        ...(patch.downloadUrl ? { downloadUrl: patch.downloadUrl } : {}),
        ...(patch.filePath ? { filePath: patch.filePath } : {}),
        ...(patch.rootKey ? { rootKey: patch.rootKey } : {}),
        ...(typeof patch.sizeBytes === 'number' ? { sizeBytes: patch.sizeBytes } : {}),
        ...(patch.mimeType ? { mimeType: patch.mimeType } : {}),
        createdAt: now,
        updatedAt: now,
        presentedAt: now,
      };
    };

    if (viewerArtifacts.some(a => a.id === patchId)) {
      void handleOpenArtifactId(patchId);
      return;
    }

    openLocalPreviewArtifact(buildLocalArtifact());
  };

  const handleAttachArtifact = (artifact: SuperAgentArtifact) => {
    const att = artifactToResourceAttachment(artifact);
    if (!att) return;
    setAttachments(prev =>
      prev.some(existing => resourceKey(existing) === resourceKey(att))
        ? prev
        : [...prev, att].slice(0, 30),
    );
    showToast(t('Attached "{title}" to prompt', { title: att.title }), 'info', 'feedback');
  };

  const handleAttachBrowserAnnotation = (
    attachment: SuperAgentResourceAttachment,
    sendImmediately = false,
  ) => {
    const nextAttachments = attachments.some(existing => resourceKey(existing) === resourceKey(attachment))
      ? attachments
      : [...attachments, attachment].slice(0, 30);
    setAttachments(nextAttachments);
    const waitingApproval = activeChat?.state === 'waiting' || Boolean(activeChat?.approvals?.length);
    if (sendImmediately && !waitingApproval && !sending) {
      const fallbackPrompt =
        attachment.annotation?.artifactKind === 'motion-project' || attachment.annotation?.mode === 'motion-selection'
          ? t('Update the Motion project based on the attached editor selection.')
          : attachment.annotation?.mode === 'code-selection'
            ? t('Update the selected code in the editor.')
            : t('Update the page based on the attached browser preview annotation.');
      const promptText = attachment.annotation?.comment?.trim() || fallbackPrompt;
      void handleSend(promptText, { overrideAttachments: nextAttachments });
      return;
    }
    showToast(t('Attached "{title}" to prompt', { title: attachment.title }), 'info', 'feedback');
  };

  const playingGameId = useMemo(() => {
    if (!viewerOpen || activeTabId === NEW_VIEWER_TAB_ID) return null;
    const current = viewerArtifacts.find(item => item.id === activeTabId);
    if (!current || current.kind !== 'game-project') return null;
    if (current.projectId) return current.projectId;
    return current.id.startsWith('game:') ? current.id.slice('game:'.length) : null;
  }, [viewerOpen, activeTabId, viewerArtifacts]);

  const gameFeed = useGameFeedController({
    enabled: active && viewerStudioMode === 'game',
    currentGameId: playingGameId,
  });
  const {
    syncExternalGame,
    updateGameRecord,
    pickSurpriseGame,
    goNext: goNextFeedGame,
    goPrevious: goPreviousFeedGame,
  } = gameFeed;

  const [activeLeaderboardOrigin, setActiveLeaderboardOrigin] = useState<{
    gameId: string;
    id: LeaderboardOrigin['id'];
    data: LeaderboardOrigin['data'];
  } | null>(null);

  const playRequestSeqRef = useRef(0);
  // Plays whose chat persistence is still in flight. A close the player makes meanwhile is recorded here
  // so the resolving snapshot neither re-adds the tab nor reopens the viewer.
  const pendingTrialRef = useRef(new Map<string, PendingTrialPresentation>());

  const handlePlayGame = useCallback(async (game: GameCard, options?: { skipFeedSync?: boolean; leaderboardOrigin?: LeaderboardOrigin }) => {
    const reqSeq = ++playRequestSeqRef.current;
    ArtifactBrowserPane.preload?.();
    playedGamesRef.current.set(game.id, game);
    if (!activeChat) {
      setRequestedMineGame(game.source === 'mine' ? game : null);
    }
    if (options?.leaderboardOrigin) {
      setActiveLeaderboardOrigin({ gameId: game.id, ...options.leaderboardOrigin });
    } else if (!options?.skipFeedSync) {
      setActiveLeaderboardOrigin(null);
    }
    if (!options?.skipFeedSync) {
      syncExternalGame(game);
    }
    const displayTitle = localizedGameTitle(game, locale);
    const patch = toGameArtifact(game, displayTitle);
    const artifactId = patch.id || `game:${game.id}`;
    if (game.external?.embeddable && viewerOpen && activeTabId === artifactId
      && (activeChat?.artifacts ?? previewArtifacts).some(item => item.id === artifactId && item.url === patch.url)) {
      return artifactId;
    }
    const now = Date.now();
    const fullArtifact: SuperAgentArtifact = {
      id: artifactId,
      kind: 'game-project',
      title: patch.title || displayTitle,
      subtitle: patch.subtitle,
      playableAd: patch.playableAd,
      ...(patch.projectId ? { projectId: patch.projectId } : {}),
      scenario: patch.scenario,
      revision: patch.revision,
      url: patch.url,
      createdAt: now,
      updatedAt: now,
      presentedAt: now,
    };

    if (activeChat) {
      const targetChatId = activeChat.id;
      const wasPersisted = activeChat.artifacts.some(item => item.id === fullArtifact.id);
      const wasOpen = openTabIds.includes(fullArtifact.id);
      const prevActiveTabId = activeTabId;
      const wasViewerOpen = viewerOpen;
      // Register the optimistic open for every play attempt, including replays of an already-persisted
      // game: the server bumps `presentedAt` and sets `activeArtifactId` on both, so the resolving snapshot
      // re-presents the artifact either way and must still respect a close the player made meanwhile.
      pendingTrialRef.current.set(fullArtifact.id, { seq: reqSeq, closedTab: false, closedViewer: false });
      // Open the trial viewer optimistically so slow chat persistence never delays iframe mount.
      if (!wasPersisted) {
        previewArtifactIdsRef.current.add(fullArtifact.id);
        setPreviewArtifacts(prev => {
          const next = prev.filter(item => item.id !== fullArtifact.id);
          next.push(fullArtifact);
          return next;
        });
      }
      setOpenTabIds(prev => (prev.includes(fullArtifact.id) ? prev : [...prev, fullArtifact.id]));
      setActiveTabId(fullArtifact.id);
      setViewerOpen(true);
      if (narrow) setViewerExpanded(true);
      try {
        const res = await updateSuperAgentChat(targetChatId, { addArtifact: patch });
        // The server set the added artifact active, so this snapshot would present it again. Keep a close
        // the player made while the PATCH ran, and a newer play or feed switch that took over meanwhile:
        // this response still merges into the chat, but must not take the tab or the viewer back.
        const pending = takePendingTrial(pendingTrialRef.current, fullArtifact.id, reqSeq);
        // Drop stale responses if the user navigated to Home or another chat while persistence ran.
        if (routedChatIdRef.current !== targetChatId) {
          return artifactId;
        }
        const stale = playRequestSeqRef.current !== reqSeq;
        // A newer play of this same game registered its own optimistic open: that attempt owns the preview
        // entry and the tab, so this older response must not drop them.
        const supersededByPlay = pendingTrialRef.current.has(fullArtifact.id);
        if (!wasPersisted && !supersededByPlay) {
          previewArtifactIdsRef.current.delete(fullArtifact.id);
          setPreviewArtifacts(prev => prev.filter(item => item.id !== fullArtifact.id));
        }
        // A superseded response is stale even when the player closed nothing: the newer play or feed switch
        // already chose what to present, so presenting this artifact again would switch away from it.
        const closedTab = pending?.closedTab === true || (stale && !supersededByPlay);
        const closedViewer = pending?.closedViewer === true || stale;
        applyChatSnapshot(res.conversation, false, closedTab || closedViewer
          ? {
              ...(closedTab ? { closedTabIds: new Set([fullArtifact.id]) } : {}),
              ...(closedViewer ? { closedViewerIds: new Set([fullArtifact.id]) } : {}),
            }
          : undefined);
        if (!stale && !closedTab && !closedViewer) {
          setViewerOpen(true);
        }
        return artifactId;
      } catch (error) {
        takePendingTrial(pendingTrialRef.current, fullArtifact.id, reqSeq);
        // A newer play of this same game owns the preview entry and the tab now: leave both alone.
        const supersededByPlay = pendingTrialRef.current.has(fullArtifact.id);
        // A newer play, feed switch or close owns what is on screen, so only this attempt's orphaned local
        // preview is rolled back; its tab, active tab and viewer belong to the newer presentation.
        const stale = playRequestSeqRef.current !== reqSeq;
        if (
          routedChatIdRef.current === targetChatId
          && !wasPersisted
          && !supersededByPlay
          && previewArtifactIdsRef.current.has(fullArtifact.id)
        ) {
          previewArtifactIdsRef.current.delete(fullArtifact.id);
          setPreviewArtifacts(prev => prev.filter(item => item.id !== fullArtifact.id));
          if (!wasOpen) {
            setOpenTabIds(prev => prev.filter(id => id !== fullArtifact.id));
            if (!stale && activeTabIdRef.current === fullArtifact.id) {
              setActiveTabId(prevActiveTabId);
              if (!wasViewerOpen) setViewerOpen(false);
            }
          }
        }
        reportGameAction('play', 'failure', game);
        showToast(error instanceof Error ? error.message : t('Could not preview resource'));
        return null;
      }
    }

    previewArtifactIdsRef.current.add(fullArtifact.id);
    setPreviewArtifacts(prev => {
      const next = prev.filter(item => item.id !== fullArtifact.id);
      next.push(fullArtifact);
      return next;
    });
    setOpenTabIds(prev => (prev.includes(fullArtifact.id) ? prev : [...prev, fullArtifact.id]));
    setActiveTabId(fullArtifact.id);
    setViewerOpen(true);
    if (narrow) setViewerExpanded(true);
    return fullArtifact.id;
  }, [activeChat, activeTabId, applyChatSnapshot, locale, narrow, openTabIds, previewArtifacts, showToast, syncExternalGame, t, viewerOpen]);

  const handleSwitchFeedGame = useCallback(async (game: GameCard) => {
    playRequestSeqRef.current += 1;
    setActiveLeaderboardOrigin(null);
    setRequestedMineGame(game.source === 'mine' ? game : null);
    playedGamesRef.current.set(game.id, game);
    if (game.source !== 'community') {
      void gameApi.play(game.id).then(updateGameRecord).catch(() => {});
    }
    const displayTitle = localizedGameTitle(game, locale);
    const patch = toGameArtifact(game, displayTitle);
    const artifactId = patch.id || `game:${game.id}`;
    const now = Date.now();
    const fullArtifact: SuperAgentArtifact = {
      id: artifactId,
      kind: 'game-project',
      title: patch.title || displayTitle,
      subtitle: patch.subtitle,
      playableAd: patch.playableAd,
      ...(patch.projectId ? { projectId: patch.projectId } : {}),
      scenario: patch.scenario,
      revision: patch.revision,
      url: patch.url,
      createdAt: now,
      updatedAt: now,
    };

    const replacingTabId =
      activeTabId.startsWith('game:') && previewArtifacts.some(item => item.id === activeTabId)
        ? activeTabId
        : null;
    // The switch replaces that trial's tab, so drop its local preview bookkeeping. A play still persisting for
    // it resolves as superseded and must not restore the tab the player moved away from.
    if (replacingTabId && replacingTabId !== fullArtifact.id) {
      previewArtifactIdsRef.current.delete(replacingTabId);
    }
    previewArtifactIdsRef.current.add(fullArtifact.id);
    setPreviewArtifacts(prev => [
      ...prev.filter(item => item.id !== replacingTabId && item.id !== fullArtifact.id),
      fullArtifact,
    ]);
    setOpenTabIds(prev => {
      if (replacingTabId) {
        const mapped = prev
          .filter(id => id === replacingTabId || id !== fullArtifact.id)
          .map(id => (id === replacingTabId ? fullArtifact.id : id));
        return mapped.includes(fullArtifact.id) ? mapped : [...mapped, fullArtifact.id];
      }
      return prev.includes(fullArtifact.id) ? prev : [...prev, fullArtifact.id];
    });
    setActiveTabId(fullArtifact.id);
    setViewerOpen(true);
    if (narrow) setViewerExpanded(true);
  }, [activeTabId, locale, narrow, previewArtifacts, updateGameRecord]);

  const handleSurpriseMe = useCallback(() => {
    ArtifactBrowserPane.preload?.();
    const next = pickSurpriseGame(playingGameId);
    if (next) {
      reportGameClick('game_market', 'surprise_me', next);
      void handleSwitchFeedGame(next);
    }
  }, [handleSwitchFeedGame, pickSurpriseGame, playingGameId]);

  // Play while you wait: the build keeps running on the server while the player tries community games.
  const runStartedAtRef = useRef(new Map<string, number>());
  const [buildStartedAt, setBuildStartedAt] = useState<number | null>(null);
  useEffect(() => {
    const chatKey = activeChat?.id;
    if (!chatKey) {
      setBuildStartedAt(null);
      return;
    }
    const started = runStartedAtRef.current;
    if (activeChatRunning) {
      // Count from when this turn began on the server (as the chat's own timer does), so a reload
      // or a late arrival does not restart the wait from zero.
      const turnStart = activeChat?.turnActivity?.startedAt
        ?? activeChat?.messages.findLast(message => message.role === 'user')?.createdAt;
      if (!started.has(chatKey)) started.set(chatKey, turnStart ?? Date.now());
      else if (turnStart && turnStart < started.get(chatKey)!) started.set(chatKey, turnStart);
      setBuildStartedAt(started.get(chatKey) ?? null);
    } else {
      started.delete(chatKey);
      setBuildStartedAt(null);
    }
  }, [activeChat?.id, activeChatRunning, activeChat?.turnActivity?.startedAt, activeChat?.messages]);

  // The build the player left is shared with the app-level notice (buildWaitStore), so it survives
  // route changes and reloads. Inside its own chat this workspace renders the same app-wide bar, so it can
  // hide it while the built game itself is on screen.
  const buildWait = useBuildWait();

  const handlePlayWhileBuilding = useCallback((artifact: SuperAgentArtifact, intent: 'play' | 'follow' = 'play') => {
    if (!activeChat) return;
    if (intent === 'follow') {
      // Notifications were turned on: keep tracking this build so its end is announced even if the player leaves.
      if (buildWait?.chatId === activeChat.id && buildWait.artifactId === artifact.id) return;
      writeBuildWait({
        chatId: activeChat.id,
        artifactId: artifact.id,
        title: buildWaitTitleFrom(artifact) ?? t('Your game'),
        startedAt: buildStartedAt,
        phase: 'building',
        updatedAt: Date.now(),
      });
      return;
    }
    const ownId = artifact.projectId ?? null;
    const current = gameFeed.currentGame;
    const next = current && current.id !== ownId && current.source !== 'mine'
      ? current
      : pickSurpriseGame(ownId);
    if (!next || next.id === ownId) {
      showToast(t('No community games to play right now'), 'info', 'feedback');
      return;
    }
    writeBuildWait({
      chatId: activeChat.id,
      artifactId: artifact.id,
      title: buildWaitTitleFrom(artifact) ?? t('Your game'),
      startedAt: buildStartedAt,
      phase: 'building',
      playedWhileWaiting: true,
      updatedAt: Date.now(),
    });
    showToast(t('Your game keeps building. Swipe up or down to switch games — we’ll call you back when it’s ready.'), 'info', 'feedback');
    // Play on the game templates page; the app-wide bar under the navigation brings the player back.
    if (onPlayCommunityGame) {
      // Leave the building chat on screen-only terms (the run keeps going on the server), so the game
      // opens as a fresh preview on the templates page instead of being added to this chat.
      resetViewerState(activeChat.artifacts.filter(item => item.kind === 'game-project').map(item => item.id));
      setActiveChat(null);
      onPlayCommunityGame(next.id);
    } else {
      void handleSwitchFeedGame(next);
    }
  }, [activeChat, buildStartedAt, buildWait, gameFeed.currentGame, handleSwitchFeedGame, onPlayCommunityGame, pickSurpriseGame, resetViewerState, showToast, t]);

  const returnToBuiltGame = useCallback((element: 'back_to_build' | 'play_built_game') => {
    if (!buildWait) return;
    reportGameClick('game_build_wait', element);
    const builtId = buildWait.artifactId;
    setOpenTabIds(prev => (prev.includes(builtId) ? prev : [...prev, builtId]));
    setActiveTabId(builtId);
    setViewerOpen(true);
    // Still building: keep tracking it, so leaving again brings the strip back and its end is announced.
    if (buildWait.phase !== 'building') writeBuildWait(null);
  }, [buildWait]);

  // The agent names the game while it builds (its first title is the prompt): keep the followed name current.
  const buildWaitArtifactTitle = buildWait && activeChat?.id === buildWait.chatId
    ? buildWaitTitleFrom(activeChat.artifacts.find(item => item.id === buildWait.artifactId))
    : null;
  useEffect(() => {
    if (!buildWait || buildWait.phase !== 'building' || !buildWaitArtifactTitle) return;
    if (buildWaitArtifactTitle !== buildWait.title) updateBuildWait({ title: buildWaitArtifactTitle });
  }, [buildWait, buildWaitArtifactTitle]);

  // This chat's run ended: mark the build finished at once (the app-level notice also polls).
  useEffect(() => {
    if (!buildWait || buildWait.phase !== 'building') return;
    if (activeChat?.id !== buildWait.chatId || activeChatRunning) return;
    const artifact = activeChat.artifacts.find(item => item.id === buildWait.artifactId);
    const phase = finishedBuildPhase(activeChat.state, artifact);
    const title = buildWaitTitleFrom(artifact);
    if (active && viewerOpen && activeTabId === buildWait.artifactId) {
      // The build finished on screen. Only a hidden page (another browser tab) still needs the system notification.
      if (!buildWait.notified) {
        notifyBuildFinishedInBackground(phase === 'stopped' ? t('Your game stopped building') : t('Your game is ready'), title ?? buildWait.title);
      }
      writeBuildWait(null);
      return;
    }
    // Phase and final name land together, so the app-level notification already uses the final name.
    updateBuildWait(title ? { phase, title } : { phase });
  }, [active, activeChat, activeChatRunning, activeTabId, buildWait, t, viewerOpen]);

  // Arriving from the app-level notice: open the built game once its chat is on screen.
  useEffect(() => {
    if (!buildWait?.focusRequested || activeChat?.id !== buildWait.chatId) return;
    if (!activeChat.artifacts.some(item => item.id === buildWait.artifactId)) return;
    const builtId = buildWait.artifactId;
    setOpenTabIds(prev => (prev.includes(builtId) ? prev : [...prev, builtId]));
    setActiveTabId(builtId);
    setViewerOpen(true);
    if (buildWait.phase === 'building') updateBuildWait({ focusRequested: false });
    else writeBuildWait(null);
  }, [activeChat, buildWait]);

  // Hidden only while the built game itself is on screen.
  // Only the on-screen workspace owns the strip; a kept-alive one in the background leaves it to the app-level notice.
  const showBuildWaitBanner = Boolean(
    active
    && buildWait
    && activeChat?.id === buildWait.chatId
    && !(viewerOpen && activeTabId === buildWait.artifactId),
  );

  const remixInFlightRef = useRef(false);
  const remixedCopyIdRef = useRef<string | null>(null);

  const handleRemixGame = useCallback(async (game: GameCard, overrides?: GameRemixOverrides): Promise<GameCard | null> => {
    if (game.multiplayer || isExternalEmbedRemixBlocked(game.id) || remixInFlightRef.current) return null;
    remixInFlightRef.current = true;
    try {
      const remixState = getRemixState();
      const template = remixTemplateFor(game.id);
      const savedPick = remixState.selections[game.id];
      const effectiveSelection = overrides
        ? {
            skinId: overrides.skinId ?? ORIGINAL_SKIN_ID,
            params: overrides.params ?? {},
            ...(overrides.hero ?? savedPick?.hero ? { hero: overrides.hero ?? savedPick?.hero } : {}),
          }
        : savedPick;
      const persistedPayload = effectiveSelection
        ? buildRemixStateInput(template, effectiveSelection, { aiThemes: remixState.aiThemes })
        : undefined;
      const remixPayload: GameRemixOverrides = {
        ...(persistedPayload?.skinId ? { skinId: persistedPayload.skinId } : {}),
        ...(persistedPayload?.params && Object.keys(persistedPayload.params).length ? { params: persistedPayload.params } : {}),
        ...(typeof persistedPayload?.hero === 'string' ? { hero: persistedPayload.hero } : {}),
        ...(typeof persistedPayload?.heroAsset === 'string' ? { heroAsset: persistedPayload.heroAsset } : {}),
        ...(persistedPayload?.assets ? { assets: persistedPayload.assets } : {}),
        ...(overrides ?? {}),
      };
      const created = await gameApi.remix(game.id, { ready: true, ...remixPayload });
      const hero = (typeof remixPayload.hero === 'string' ? remixPayload.hero : undefined) ?? created.game.remixState?.hero;
      recordGameCopy(created.game.id, {
        templateId: game.id,
        skinId: created.game.remixState?.skinId ?? remixPayload.skinId ?? ORIGINAL_SKIN_ID,
        params: created.game.remixState?.params ?? remixPayload.params ?? {},
        ...(hero ? { hero } : {}),
      });
      reportGameCreate('remix', { game: created.game, handoff: 'super_agent' }, { source: game });
      const previousCopyId = remixedCopyIdRef.current;
      remixedCopyIdRef.current = created.game.id;
      setLatestRemixedGame(created.game);
      updateGameRecord(created.game);
      // Attach the playable copy so the next prompt edits it in place instead of starting a new game.
      const copyAttachment = toGameResourceAttachment(created.game, localizedGameTitle(created.game, locale));
      // Reserve a slot so the copy is never trimmed by the 30-attachment cap.
      setAttachments(prev => [
        ...prev.filter(att => !(att.kind === 'game-project' && (att.id === previousCopyId || att.id === created.game.id))).slice(0, 29),
        copyAttachment,
      ]);
      showToast(t('Remixed into your games: {title}', { title: localizedGameTitle(created.game, locale) }), 'info', 'feedback');
      await handlePlayGame(created.game);
      return created.game;
    } catch (error) {
      reportGameCreate('remix', { error: error instanceof TypeError ? 'service_unavailable' : 'rejected' }, { source: game });
      showToast(t('Could not remix template'), 'error');
      return null;
    } finally {
      remixInFlightRef.current = false;
    }
  }, [handlePlayGame, locale, showToast, t, updateGameRecord]);

  // A ready-made edit request about one game: that game is attached whatever the draft currently holds.
  const handleSendGamePrompt = (artifact: SuperAgentArtifact, prompt: string) => {
    const id = artifact.projectId || artifact.id.replace(/^game:/, '');
    const game = playedGamesRef.current.get(id) ?? null;
    const att = game ? toGameResourceAttachment(game, localizedGameTitle(game, locale)) : artifactToResourceAttachment(artifact);
    // A hand-off of this copy belongs to the conversation the request goes to; if it is never sent, it is cleared.
    const handOff = getRemixState().agentEdits[id];
    const ownsHandOff = Boolean(handOff && !handOff.finishedAt && !handOff.chatId);
    return handleSend(prompt, {
      ...(att ? { overrideAttachments: [att], keepDraftAttachments: true } : {}),
      followUpBehavior: 'queue',
      ...(ownsHandOff ? { onTargetChat: (chatId: string) => claimAgentEdit(id, chatId) } : {}),
    }).then(sent => {
      if (ownsHandOff && !sent) clearAgentEdit(id);
      return sent;
    });
  };

  const handleDeployGame = useCallback(async (game: GameCard) => {
    const openedArtifactId = await handlePlayGame(game);
    if (openedArtifactId) {
      setPendingDeployArtifactId(openedArtifactId);
    }
  }, [handlePlayGame]);

  const handleResumeAfterAccount = async (card: SuperAgentActionCard, { plan, key }: { plan?: string; key: string }) => {
    // One stable requestId per card instance: a retry after a lost response replays instead of enqueueing twice.
    let requestId = resumeRequestIds.current.get(key);
    if (!requestId) {
      requestId = `sa-resume-${typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Date.now().toString(36)}`;
      resumeRequestIds.current.set(key, requestId);
    }
    const publish = card.kind === 'web_publish_sign_in';
    const topUp = card.kind === 'top_up';
    const concurrency = card.kind === 'concurrency_limit';
    const tierUpgrade = card.kind === 'upgrade_tier';
    const billing = card.kind === 'billing_attention';
    const target = publish
      ? [card.targetKind, card.targetId].filter(Boolean).join(' ')
      : '';
    const continued = await handleSend(
      t(publish
        ? 'Signed in — please publish again.'
        : topUp
          ? 'Balance topped up — please continue.'
          : concurrency || tierUpgrade
            ? 'Plan upgraded — please continue.'
            : billing
              ? 'Billing updated — please continue.'
              : 'Signed in — please continue.'),
      {
        requestId,
        hiddenInstructions: publish
          ? 'The user just signed in to OpenDesign. Retry the web publish that failed with sign-in required in the previous turn'
            + (target ? ` (target: ${target})` : '')
            + ', calling the same publish tool with the same target and arguments. Do not regenerate, rebuild or edit the content first; publish it as it is now and share the resulting link. Do not ask the user to reply again.'
          : topUp
            ? 'The user just topped up their OpenDesign balance or upgraded their plan. Re-check account status if needed and retry the media generation that was blocked by low balance in the previous turn, with the same brief and settings. Do not ask the user to reply again.'
            : concurrency
              ? 'The user just upgraded their OpenDesign plan for higher concurrency. Re-check account status if needed and retry the media generation or build task that was blocked by concurrency limit in the previous turn, with the same brief and settings. Do not ask the user to reply again.'
              : tierUpgrade
                ? 'The user just upgraded their OpenDesign plan to unlock the requested model or capability. Re-check account status if needed and retry the generation that was blocked by plan tier limits in the previous turn, with the same brief and settings. Do not ask the user to reply again.'
                : billing
                  ? 'The user just resolved their OpenDesign billing issue. Re-check account status if needed and retry the task that was paused by billing attention in the previous turn, with the same brief and settings. Do not ask the user to reply again.'
                  : 'The user just signed in to OpenDesign' + (plan ? ` (plan: ${plan})` : '')
                    + '. Retry the media generation that was blocked by sign-in or plan in the previous turn, with the same brief and settings. Do not ask the user to reply again.',
        followUpBehavior: 'queue',
        overrideAttachments: [],
        keepDraftAttachments: true,
      },
    );
    if (!continued) throw new Error(t('Could not continue the conversation. Try again.'));
  };

  const handleOpenActionCardSettings = (card: SuperAgentActionCard, target: 'account' | 'api_key') => {
    if (target === 'api_key') {
      // The account detail has no key form; open the provider list where a media provider key can be added.
      if (onOpenProviderSettings) onOpenProviderSettings(undefined, card.entry);
      else onOpenModelSettings?.();
      return;
    }
    if (onOpenProviderSettings) onOpenProviderSettings('account', card.entry);
    else onOpenAccountSettings?.();
  };

  const handleTriggerActionCard = useCallback(async (card: SuperAgentActionCard) => {
    // Account cards (including publish sign-in) complete inside the card and resume via handleResumeAfterAccount.
    if (card.kind === 'sign_in' || card.kind === 'upgrade_free' || card.kind === 'upgrade_go' || card.kind === 'web_publish_sign_in') return;
    if (card.kind === 'configure_key') {
      if (onOpenProviderSettings) {
        onOpenProviderSettings(card.provider, card.entry);
      } else {
        onOpenModelSettings?.();
      }
      return;
    }

    if (onOpenProviderSettings) {
      onOpenProviderSettings(card.provider ?? 'account', card.entry);
    } else if (onOpenAccountSettings) {
      onOpenAccountSettings();
    } else {
      onOpenModelSettings?.();
    }
  }, [onOpenAccountSettings, onOpenModelSettings, onOpenProviderSettings]);

  const handleUseGameInAgent = useCallback(async (artifact: SuperAgentArtifact, overrides?: GameRemixOverrides): Promise<GameCard | null | void> => {
    if (isMultiplayerGameArtifact(artifact)) return;
    const gameId = artifact.projectId || (artifact.id.startsWith('game:') ? artifact.id.slice('game:'.length) : '');
    if (gameId && isExternalEmbedRemixBlocked(gameId)) return;
    let game: GameCard | null =
      (gameId ? playedGamesRef.current.get(gameId) ?? null : null)
      ?? (gameId ? getExternalPlayableGameById(gameId) ?? [...communityGames, ...bundledGames].find(item => item.id === gameId) ?? null : null);

    if (!game && gameId) {
      try {
        const res = await gameApi.catalog();
        game = res.games?.find(item => item.id === gameId) ?? null;
        if (game) playedGamesRef.current.set(game.id, game);
      } catch {
        /* ignore offline catalog lookup */
      }
    }

    if (game?.multiplayer) return;
    if (game && isExternalEmbedRemixBlocked(game.id)) return;
    if (game && game.source !== 'mine') {
      // The remix panel's "make it mine" passes the theme and numbers: that copies the template at once.
      // A plain 做同款 (no overrides) stages the template in the composer, like every other entry.
      if (!game.external && overrides) {
        return handleRemixGame(game, overrides);
      }
      setGameTemplateSeed({ id: ++handoffSeqRef.current, game });
      showToast(t('Remix - edit in the left input box'), 'info', 'feedback');
      return;
    }

    const att = game
      ? toGameResourceAttachment(game, localizedGameTitle(game, locale))
      : artifactToResourceAttachment(artifact);
    if (!att) return;
    setAttachments(prev =>
      prev.some(existing => resourceKey(existing) === resourceKey(att))
        ? prev
        : [...prev, att].slice(0, 30),
    );
    showToast(t('Attached "{title}" to prompt', { title: att.title }), 'info', 'feedback');
  }, [handleRemixGame, locale, showToast, t]);

  const externalMirrorGame = useMemo(() => {
    if (chatId || !requestedMineGame || requestedMineGame.source !== 'mine') return null;
    const isListedMirror = externalTasks.some(item => item.studio === 'game' && item.projectId === requestedMineGame.id);
    return isListedMirror || Boolean(requestedMineGame.mcpOrigin) ? requestedMineGame : null;
  }, [chatId, externalTasks, requestedMineGame]);

  const handleDismissExternalTaskLocal = useCallback(async (studio: 'game', projectId: string) => {
    try {
      if (agentTasks) {
        await agentTasks.dismissExternalTask(studio, projectId);
      } else {
        await dismissExternalSuperAgentTask(studio, projectId);
        setLocalExternalTasks(prev => prev.filter(item => !(item.studio === studio && item.projectId === projectId)));
      }
      if (requestedMineGame?.id === projectId) setRequestedMineGame(null);
      showToast(t('Hidden from Tasks. Still available in Library.'), 'info', 'feedback');
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not hide external game'), 'error', 'feedback');
    }
  }, [agentTasks, requestedMineGame?.id, showToast, t]);

  const handleTakeOverExternalGame = useCallback(async (game: GameCard) => {
    if (takingOverExternalGame) return;
    setTakingOverExternalGame(true);
    try {
      // Reuse an existing linked conversation if another tab or earlier click already took over this game.
      const existing = await listSuperAgentChats(game.id).catch(() => ({ conversations: [], externalTasks: [] }));
      if (existing.conversations.length > 0) {
        setRequestedMineGame(null);
        onChatIdChange(existing.conversations[0].id);
        return;
      }

      const displayTitle = localizedGameTitle(game, locale);
      const artifactPatch = toGameArtifact(game, displayTitle);
      const res = await createSuperAgentChat({
        title: displayTitle,
        intent: 'game',
        initialArtifact: artifactPatch,
        externalHandoff: {
          studio: 'game',
          projectId: game.id,
          title: displayTitle,
          ...(game.mcpOrigin ? { origin: game.mcpOrigin } : {}),
          handedOffAt: Date.now(),
        },
        runtimeId: selection.runtimeId,
        engine: selection.engine,
        model: selection.model === 'default' ? undefined : selection.model,
        permissionMode,
      });
      const created = res.conversation;
      setRequestedMineGame(null);
      if (!agentTasks) {
        setLocalExternalTasks(prev => prev.filter(item => !(item.studio === 'game' && item.projectId === game.id)));
      }
      applyChatSnapshot(created, true);
      const gameAttachment = toGameResourceAttachment(game, displayTitle);
      setAttachments([gameAttachment]);
      setViewerOpen(true);
      onChatIdChange(created.id);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not start local thread'), 'error', 'feedback');
    } finally {
      setTakingOverExternalGame(false);
    }
  }, [
    agentTasks,
    applyChatSnapshot,
    locale,
    onChatIdChange,
    permissionMode,
    selection.engine,
    selection.model,
    selection.runtimeId,
    showToast,
    t,
    takingOverExternalGame,
  ]);

  useEffect(() => {
    if (chatId || homeVisit) {
      setRequestedMineGame(null);
    }
  }, [chatId, homeVisit]);

  useEffect(() => {
    if (!active || !requestedGameId) {
      if (!requestedGameId) {
        handledRequestedGameRef.current = null;
        setRequestedMineGame(null);
      }
      return;
    }
    if (handledRequestedGameRef.current === requestedGameId) return;
    handledRequestedGameRef.current = requestedGameId;

    let cancelled = false;
    const staticMatch =
      getExternalPlayableGameById(requestedGameId)
      ?? [...communityGames, ...bundledGames].find(item => item.id === requestedGameId);
    if (staticMatch) {
      void handlePlayGame(staticMatch);
      return;
    }

    if (requestedGameId.startsWith('ext-')) {
      void fetchExternalPlayableCatalog()
        .then(() => {
          if (cancelled) return;
          const externalMatch = getExternalPlayableGameById(requestedGameId);
          if (externalMatch) void handlePlayGame(externalMatch);
        })
        .catch(() => { /* ignore if external feed is unavailable */ });
      return () => {
        cancelled = true;
      };
    }

    void gameApi.catalog()
      .then(res => {
        if (cancelled) return;
        const found = res.games?.find(item => item.id === requestedGameId);
        if (found) {
          void handlePlayGame(found);
        }
      })
      .catch(() => { /* ignore if game service is offline */ });

    return () => {
      cancelled = true;
    };
  }, [active, requestedGameId, handlePlayGame]);

  const closeViewer = useCallback(() => {
    playRequestSeqRef.current += 1;
    // A play still persisting must not reopen the pane the player just closed.
    for (const pending of pendingTrialRef.current.values()) pending.closedViewer = true;
    setPendingDeployArtifactId(null);
    setViewerExpanded(false);
    setViewerOpen(false);
    setAutomaticallyOpenedMotionId(null);
  }, []);

  useEffect(() => {
    if (active && browseGameTemplates) closeViewer();
  }, [active, browseGameTemplates, closeViewer]);

  const handleCloseTab = (tabId: string) => {
    if (automaticallyOpenedMotionId === tabId) setAutomaticallyOpenedMotionId(null);
    const target = viewerArtifacts.find(item => item.id === tabId);
    const isLocalPreview = previewArtifactIdsRef.current.has(tabId);
    // Closing a trial that is still being persisted is a deliberate dismissal of that artifact.
    const pendingTrial = pendingTrialRef.current.get(tabId);
    if (pendingTrial) pendingTrial.closedTab = true;
    if (target?.kind === 'web') {
      void closeSuperAgentBrowserTab(
        isLocalPreview ? null : (activeChat?.id ?? null),
        safeBrowserTabId(tabId),
        previewBrowserSessionIdRef.current,
      );
    }
    closeGamePublishIfActive(tabId);
    previewArtifactIdsRef.current.delete(tabId);
    setPreviewArtifacts(prev => prev.filter(item => item.id !== tabId));
    setOpenTabIds(prev => {
      const next = prev.filter(id => id !== tabId);
      const closingActive = activeTabId === tabId;
      if (closingActive) {
        setActiveTabId(next.at(-1) ?? NEW_VIEWER_TAB_ID);
      }
      if (next.length === 0 && closingActive && (target?.kind === 'game-project' || !activeChat)) {
        setViewerOpen(false);
      }
      return next;
    });
  };

  const handleCopyText = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      showToast(t('Copied to clipboard'), 'info', 'feedback');
    } catch {
      showToast(t('Could not copy to clipboard'));
    }
  };

  const agentsLoaded = agentDir !== null || runtimesDir !== null;
  const openRuntimes = useCallback(() => {
    openAgentRuntimesSettings();
    onOpenAgentSettings();
  }, [onOpenAgentSettings]);

  const agentStatus = useMemo(() => {
    if (!agentsLoaded) {
      return { label: t('Local Agents'), detail: t('Checking Agent runtimes…'), ready: false, count: 0, loading: true };
    }
    const readyOnlineRuntimes = availableRuntimes.filter(rt => rt.status === 'online' && rt.runnableAgentIds.length > 0);
    const selectedRuntime = availableRuntimes.find(rt => rt.id === selection.runtimeId && rt.status === 'online');
    const targetRuntime = selectedRuntime ?? readyOnlineRuntimes[0] ?? availableRuntimes.find(rt => rt.status === 'online');
    const readyAgents = targetRuntime
      ? targetRuntime.agents.filter(item => item.installed && item.auth !== 'signed-out')
      : [];

    if (readyOnlineRuntimes.length > 0 && readyAgents.length > 0) {
      const activeFirst = [
        ...readyAgents.filter(item => item.id === selection.engine),
        ...readyAgents.filter(item => item.id !== selection.engine),
      ];
      const label = activeFirst.length <= 2
        ? activeFirst.map(a => a.label).join(' · ')
        : `${activeFirst[0].label} · +${activeFirst.length - 1}`;
      const detail =
        readyOnlineRuntimes.length > 1
          ? t('{count} runtimes connected', { count: readyOnlineRuntimes.length })
          : targetRuntime?.kind === 'local-bridge'
            ? t('Bridge · {name}', { name: targetRuntime.name })
            : targetRuntime?.kind === 'remote-service'
              ? t('Hosted · {name}', { name: targetRuntime.name })
              : t('Local Agent connected');
      return {
        label,
        detail,
        ready: true,
        count: readyAgents.length,
        loading: false,
      };
    }

    return {
      label: t('No Agent connected'),
      detail: runtimesDir && !runtimesDir.localDirectAvailable
        ? t('Connect local machine or service')
        : t('Configure Local Agent'),
      ready: false,
      count: 0,
      loading: false,
    };
  }, [availableRuntimes, agentsLoaded, selection.runtimeId, selection.engine, runtimesDir, t]);

  useEffect(() => {
    if (!active || !pendingAutoSend || sending) return;
    const { payload } = pendingAutoSend;
    const existingChatId = payload.existingChatId;
    if (!existingChatId && !agentsLoaded) return;
    // The default-Agent and runtime effects may have just queued a new engine in this same commit
    // (including the fallback for a Bridge or hosted runtime that cannot run the pick); send once it lands.
    const targetRuntime = availableRuntimes.find(item => item.id === (selection.runtimeId ?? LOCAL_DIRECT_RUNTIME_ID));
    const desiredEngine = !activeChat && launchHostAgent !== undefined && targetRuntime
      ? targetRuntime.kind === 'local-direct'
        ? userPickedEngineRef.current ? undefined
          : defaultEngineForRuntime(targetRuntime, agents, agentDir?.default ?? null, launchHostAgent)
        : targetRuntime.status === 'online'
          ? effectiveEngineForRuntime(targetRuntime, selection.engine, agents, agentDir?.default ?? null, launchHostAgent, userPickedEngineRef.current)
          : undefined
      : undefined;
    const awaitingDefaultEngine = Boolean(desiredEngine && desiredEngine !== selection.engine);
    const needsAgentSync = !existingChatId && agentStatus.ready && Boolean(
      (!lastDefaultKeyRef.current
        && !userPickedEngineRef.current
        && agentDir
        && ((agentDir.default && agents.some(item => item.id === agentDir.default!.agent))
          || (!activeChat && agents.some(item => item.installed && item.auth !== 'signed-out'))))
      || (launchHostAgent === undefined && !userPickedEngineRef.current && !activeChat)
      || awaitingDefaultEngine,
    );
    const needsRuntimeSync = !existingChatId && agentStatus.ready && Boolean(
      runtimesDir
      && !selection.runtimeId
      && (runtimesDir.defaultRuntimeId || !runtimesDir.localDirectAvailable)
      && runtimesDir.runtimes.some(item => item.status === 'online'),
    );
    if (needsAgentSync || needsRuntimeSync) return;
    // The routed conversation is still loading: wait for it instead of dropping the task.
    if (existingChatId && chatId === existingChatId && activeChat?.id !== existingChatId) return;
    if (dispatchedHandoffIdsRef.current.has(pendingAutoSend.id)) return;
    dispatchedHandoffIdsRef.current.add(pendingAutoSend.id);
    setPendingAutoSends(current => current.filter(entry => entry.id !== pendingAutoSend.id));

    if (existingChatId && (chatId !== existingChatId || activeChat?.id !== existingChatId)) return;
    const handoffAttachments = payload.attachments ?? [];

    if (!existingChatId && !agentStatus.ready) {
      setDraftSeed({
        id: pendingAutoSend.id,
        text: payload.prompt,
        ...(payload.hiddenInstructions ? { hiddenInstructions: payload.hiddenInstructions } : {}),
        mode: payload.mode,
        ...(payload.designModule ? { designModule: payload.designModule } : {}),
      });
      if (payload.initialArtifact) {
        const intent = modeChatIntent(payload.mode);
        void createSuperAgentChat({
          ...(selection.runtimeId ? { runtimeId: selection.runtimeId } : {}),
          engine: selection.engine,
          model: selection.model !== 'default' ? selection.model : undefined,
          permissionMode,
          ...(intent ? { intent } : {}),
          ...(payload.title ? { title: payload.title } : {}),
          initialArtifact: payload.initialArtifact,
        })
          .then(created => {
            applyChatSnapshot(created.conversation, true);
            if (created.conversation.artifacts.length > 0) setViewerOpen(true);
            onChatIdChange(created.conversation.id, true);
          })
          .catch(() => { /* keep draft seed only */ });
      }
      if (payload.prompt.trim() || handoffAttachments.length > 0 || payload.initialArtifact) {
        showToast(t('Loaded into Super Agent'), 'info', 'feedback');
      }
      return;
    }

    void (async () => {
      setSending(true);
      try {
        const intent = modeChatIntent(payload.mode);
        const target = activeChat && (existingChatId || (payload.newChat === false && !payload.initialArtifact))
          ? activeChat
          : (
              await createSuperAgentChat({
                ...(selection.runtimeId ? { runtimeId: selection.runtimeId } : {}),
                engine: selection.engine,
                model: selection.model !== 'default' ? selection.model : undefined,
                permissionMode,
                ...(intent ? { intent } : {}),
                ...(payload.title ? { title: payload.title } : {}),
                ...(payload.initialArtifact ? { initialArtifact: payload.initialArtifact } : {}),
              })
            ).conversation;

        if (target.id !== activeChat?.id) {
          applyChatSnapshot(target, true);
          if (target.artifacts.length > 0) setViewerOpen(true);
          onChatIdChange(target.id, true);
        }

        const requestId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `sa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        if (!existingChatId) {
          setAttachments([]);
          setDraftSeed({ id: ++handoffSeqRef.current, text: '' });
        }
        const result = await startSuperAgentTurn(target.id, {
          requestId,
          text: payload.prompt,
          ...(payload.hiddenInstructions?.trim() ? { hiddenInstructions: payload.hiddenInstructions.trim() } : {}),
          ...(payload.contextTags?.length ? { contextTags: payload.contextTags } : {}),
          ...(payload.mode ? { mode: payload.mode } : {}),
          ...(existingChatId ? { followUpBehavior: 'queue' as const } : {
            ...(selection.runtimeId ? { runtimeId: selection.runtimeId } : {}),
            engine: selection.engine,
            model: selection.model,
            reasoning: selection.reasoning,
            permissionMode,
          }),
          attachments: handoffAttachments,
        });
        if (!existingChatId || routedChatIdRef.current === target.id) applyChatSnapshot(result.conversation, false);
      } catch (error) {
        if (existingChatId) {
          showToast(error instanceof Error ? error.message : t('Could not start Super Agent'));
          return;
        }
        setAttachments(handoffAttachments);
        setDraftSeed({
          id: ++handoffSeqRef.current,
          text: payload.prompt,
          ...(payload.hiddenInstructions ? { hiddenInstructions: payload.hiddenInstructions } : {}),
          ...(payload.contextTags?.length ? { contextTags: payload.contextTags } : {}),
          mode: payload.mode,
          ...(payload.designModule ? { designModule: payload.designModule } : {}),
        });
        showToast(error instanceof Error ? error.message : t('Could not start Super Agent'));
      } finally {
        setSending(false);
      }
    })();
  }, [
    active,
    chatId,
    pendingAutoSend,
    sending,
    agentsLoaded,
    agentDir,
    agents,
    runtimesDir,
    agentStatus.ready,
    activeChat,
    launchHostAgent,
    availableRuntimes,
    selection.runtimeId,
    selection.engine,
    selection.model,
    selection.reasoning,
    permissionMode,
    applyChatSnapshot,
    onChatIdChange,
    showToast,
    t,
  ]);

  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState<'positive' | 'negative' | 'note'>('note');
  const [feedbackNote, setFeedbackNote] = useState('');
  const [feedbackIncludeLogs, setFeedbackIncludeLogs] = useState(true);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);

  const handleExportSessionLogs = useCallback(() => {
    if (!activeChat) {
      showToast(t('Start a conversation first to export its session log.'), 'info', 'feedback');
      return;
    }
    const url = superAgentSessionExportUrl(activeChat.id);
    const link = document.createElement('a');
    link.href = url;
    link.download = `openmotion-session-${activeChat.id.slice(0, 12)}.zip`;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast(t('Downloading session log ZIP…'), 'info', 'feedback');
  }, [activeChat, showToast, t]);

  const handleCompactSession = useCallback(async () => {
    if (!activeChat) {
      showToast(t('Start a conversation first to compact history.'), 'info', 'feedback');
      return;
    }
    if (activeChat.state === 'running') {
      showToast(t('Wait for the current run to finish before compacting.'), 'info', 'feedback');
      return;
    }
    try {
      const result = await compactSuperAgentChat(activeChat.id);
      if (result.conversation) {
        applyChatSnapshot(result.conversation);
      }
      showToast(
        t('Compacted {count} messages into a concise summary.', { count: result.compactedCount }),
        'info',
        'feedback',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Failed to compact conversation'), 'error', 'feedback');
    }
  }, [activeChat, applyChatSnapshot, showToast, t]);

  const handleComposerCommand = useCallback(
    (command: ComposerCommandId) => {
      if (command === 'compact') {
        void handleCompactSession();
        return;
      }
      if (command === 'export-logs') {
        handleExportSessionLogs();
        return;
      }
      if (command === 'feedback') {
        setFeedbackRating('note');
        setFeedbackNote('');
        setFeedbackIncludeLogs(Boolean(activeChat));
        setFeedbackOpen(true);
      }
    },
    [activeChat, handleCompactSession, handleExportSessionLogs],
  );

  const turnFeedbackSeqRef = useRef<Record<string, number>>({});

  const handleRateTurn = useCallback(async (input: import('./ExecutionTimeline').SuperAgentTurnFeedbackSubmit) => {
    const chatId = activeChat?.id;
    const seqKey = `${chatId ?? 'draft'}:${input.turnId}`;
    const seq = (turnFeedbackSeqRef.current[seqKey] ?? 0) + 1;
    turnFeedbackSeqRef.current[seqKey] = seq;
    const prevEntry = activeChat?.turnFeedback?.[input.turnId];
    if (chatId) {
      setActiveChat(prev => {
        if (!prev || prev.id !== chatId) return prev;
        const nextMap = { ...(prev.turnFeedback ?? {}) };
        if (input.rating === 'clear') {
          delete nextMap[input.turnId];
        } else {
          nextMap[input.turnId] = {
            rating: input.rating,
            ...(input.reasons?.length ? { reasons: input.reasons } : {}),
            ...(input.note ? { note: input.note } : {}),
            scene: input.scene,
            updatedAt: Date.now(),
          };
        }
        return {
          ...prev,
          turnFeedback: Object.keys(nextMap).length > 0 ? nextMap : undefined,
        };
      });
    }
    try {
      const res = await submitSuperAgentFeedback({
        chatId: chatId ?? null,
        turnId: input.turnId,
        rating: input.rating,
        reasons: input.reasons,
        note: input.note,
        scene: input.scene,
        artifactKind: input.artifactKind,
        action: input.action,
        includeLogs: input.action === 'update_reason' && input.rating === 'negative',
      });
      if (chatId && turnFeedbackSeqRef.current[seqKey] === seq && res.turnFeedback !== undefined) {
        const savedFeedback = res.turnFeedback;
        setActiveChat(prev => {
          if (!prev || prev.id !== chatId) return prev;
          const nextMap = { ...(prev.turnFeedback ?? {}) };
          if (savedFeedback === null) delete nextMap[input.turnId];
          else nextMap[input.turnId] = savedFeedback;
          return {
            ...prev,
            turnFeedback: Object.keys(nextMap).length > 0 ? nextMap : undefined,
          };
        });
      }
    } catch (err) {
      if (chatId && turnFeedbackSeqRef.current[seqKey] === seq) {
        setActiveChat(prev => {
          if (!prev || prev.id !== chatId) return prev;
          const nextMap = { ...(prev.turnFeedback ?? {}) };
          if (prevEntry) nextMap[input.turnId] = prevEntry;
          else delete nextMap[input.turnId];
          return {
            ...prev,
            turnFeedback: Object.keys(nextMap).length > 0 ? nextMap : undefined,
          };
        });
      }
      showToast(err instanceof Error ? err.message : t('Failed to submit feedback'), 'error', 'feedback');
      throw err;
    }
  }, [activeChat, showToast, t]);

  const handleSubmitFeedback = useCallback(async () => {
    const trimmed = feedbackNote.trim();
    if (!trimmed || feedbackSubmitting) return;
    setFeedbackSubmitting(true);
    try {
      await submitSuperAgentFeedback({
        chatId: activeChat?.id ?? null,
        rating: feedbackRating,
        note: trimmed,
        includeLogs: Boolean(activeChat) && feedbackIncludeLogs,
      });
      setFeedbackOpen(false);
      setFeedbackNote('');
      showToast(t('Feedback saved with session diagnostics.'), 'info', 'feedback');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Failed to submit feedback'), 'error', 'feedback');
    } finally {
      setFeedbackSubmitting(false);
    }
  }, [activeChat, feedbackIncludeLogs, feedbackNote, feedbackRating, feedbackSubmitting, showToast, t]);

  const getDockedSidebarWidth = useCallback(() => {
    if (!sidebarDockedRef.current) return 0;
    const sidebarEl = rootRef.current?.querySelector<HTMLElement>('.om-sa-sidebar-slot');
    const measured = sidebarEl ? Math.round(sidebarEl.getBoundingClientRect().width) : 0;
    return measured > 0 ? measured : 240;
  }, []);

  const effectiveViewerWidth =
    viewerExpanded || narrow || viewerWidth === null
      ? null
      : clampSuperAgentViewerWidth(viewerWidth, containerWidth, getDockedSidebarWidth());

  const maxViewerWidth = clampSuperAgentViewerWidth(10_000, containerWidth, getDockedSidebarWidth());
  const activeViewerArtifact = viewerArtifacts.find(item => item.id === activeTabId);
  const motionEditor = activeViewerArtifact?.kind === 'motion-project' && Boolean(activeViewerArtifact.projectId);
  const stackedViewer = stackedArtifactViewerHeight(containerHeight, viewerHeight, motionEditor);
  const viewerSizeStyle = narrow && !viewerExpanded && containerHeight > 0
    ? { flexBasis: stackedViewer.value }
    : effectiveViewerWidth === null
      ? undefined
      : { width: effectiveViewerWidth, flexBasis: effectiveViewerWidth, flexGrow: 0, flexShrink: 1, maxWidth: '100%' };

  const startResize = (clientX: number) => {
    const currentWidth = effectiveViewerWidth
      ?? Math.round(rootRef.current?.querySelector<HTMLElement>('.om-sa-viewer-slot')?.getBoundingClientRect().width || clampSuperAgentViewerWidth(560, containerWidth, getDockedSidebarWidth()));
    dragStartRef.current = { startX: clientX, startWidth: currentWidth };
  };

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragStartRef.current;
      if (!drag) return;
      const totalWidth = rootRef.current?.clientWidth ?? 0;
      const dockedSidebar = getDockedSidebarWidth();
      const delta = drag.startX - event.clientX;
      setViewerWidth(clampSuperAgentViewerWidth(drag.startWidth + delta, totalWidth, dockedSidebar));
    };
    const onUp = () => {
      dragStartRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [getDockedSidebarWidth]);

  const handlePrefetchChat = useCallback((id: string) => {
    prefetchSuperAgentChat(id);
    const summary = conversations.find(item => item.id === id);
    if ((summary?.artifactCount ?? 0) > 0) {
      void ArtifactBrowserPane.preload().catch(() => {});
    }
  }, [conversations]);

  const viewedChatForRead = active && !loadingChat && !loadFailed && activeChat?.id === chatId
    ? activeChat
    : null;
  const localTaskResultRead = useReadTaskResults(usesGlobalSidebar ? null : viewedChatForRead);
  const taskResultRead = agentTasks ? agentTasks.taskResultRead : localTaskResultRead;

  useEffect(() => {
    if (!setGlobalViewedChat) return;
    setGlobalViewedChat(viewedChatForRead);
    return () => setGlobalViewedChat(null);
  }, [setGlobalViewedChat, viewedChatForRead]);

  const sidebarNode = usesGlobalSidebar ? null : (
    <ConversationSidebar
      conversations={conversations}
      externalTasks={externalTasks}
      taskResultRead={taskResultRead}
      activeId={chatId}
      activeExternalGameId={externalMirrorGame?.id ?? null}
      loading={loadingList}
      agentStatus={agentStatus}
      onSelect={id => {
        setRequestedMineGame(null);
        onChatIdChange(id);
        if (sidebarAsDrawer) setSidebarOpen(false);
      }}
      onSelectExternalGame={projectId => {
        if (onOpenGameStudio) {
          onOpenGameStudio(projectId);
        } else {
          void gameApi.catalog().then(res => {
            const found = res.games?.find(item => item.id === projectId);
            if (found) void handlePlayGame(found);
          }).catch(() => {});
        }
        if (sidebarAsDrawer) setSidebarOpen(false);
      }}
      onDismissExternalTask={handleDismissExternalTaskLocal}
      onPrefetch={handlePrefetchChat}
      onCreate={handleCreateConversation}
      onTogglePin={(id, pinned) => void handleTogglePin(id, pinned)}
      onRename={(id, title) => handleRename(id, title)}
      onDelete={id => void handleDelete(id)}
      onCollapse={() => setSidebarOpen(false)}
      onOpenAgentSettings={() => {
        if (!agentStatus.ready && runtimesDir && !runtimesDir.localDirectAvailable) {
          openRuntimes();
        } else {
          onOpenAgentSettings();
        }
      }}
    />
  );

  return (
    <div
      ref={rootRef}
      className="om-super-agent"
      data-viewer-open={viewerOpen || undefined}
      data-viewer-expanded={viewerExpanded || undefined}
      data-stage-viewer={isStageViewerActive || undefined}
    >
      <StudioToastViewport toasts={toasts} dismissToast={dismissToast} />

      {!usesGlobalSidebar && !sidebarAsDrawer && sidebarOpen && (
        <div className="om-sa-sidebar-slot">
          {sidebarNode}
        </div>
      )}

      {/* Release the modal focus and pointer handling as soon as the drawer closes. */}
      {!usesGlobalSidebar && sidebarAsDrawer && sidebarOpen && (
        <Dialog.Root open onOpenChange={setSidebarOpen}>
          <Dialog.Portal>
            <Dialog.Backdrop className="om-sa-dialog-backdrop" />
            <Dialog.Popup className="om-sa-sidebar-drawer" aria-label={t('Conversations')} onKeyDown={e => e.stopPropagation()}>
              {sidebarNode}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}

        <div className="om-sa-center-slot" style={viewerOpen && viewerExpanded ? { display: 'none' } : undefined}>
          <ConversationStream
            catalogComposerRef={catalogComposerRef}
            active={active}
            chat={presentedChat}
            homeVisit={homeVisit}
            conversations={conversations}
            activeArtifacts={viewerArtifacts}
            requestedMode={requestedMode}
            requestedDesignModule={requestedDesignModule}
            browseGameTemplates={browseGameTemplates}
            isGameStudioRoute={isGameStudioRoute}
            playingGameId={playingGameId}
            externalMirrorGame={externalMirrorGame}
            takingOverExternalGame={takingOverExternalGame}
            onTakeOverExternalGame={game => void handleTakeOverExternalGame(game)}
            onOpenExternalMirrorPreview={() => {
              if (externalMirrorGame) void handlePlayGame(externalMirrorGame);
            }}
            loading={loadingChat}
            loadFailed={loadFailed}
            sending={sending}
            sidebarOpen={usesGlobalSidebar ? true : (!sidebarAsDrawer && sidebarOpen)}
            viewerOpen={viewerOpen}
            activeViewerArtifactId={viewerOpen ? (activeViewerArtifact?.id ?? null) : null}
            counts={resourcesCatalog?.counts ?? null}
            attachments={attachments}
            draftSeed={draftSeed}
            gameTemplateSeed={gameTemplateSeed}
            agents={agents}
            agentsLoaded={agentsLoaded}
            runtimes={availableRuntimes}
            localDirectAvailable={runtimesDir?.localDirectAvailable ?? true}
            launchHostAgent={launchHostAgent ?? null}
            onHostPromptCopied={copied => showToast(
              t(copied ? 'Prompt copied. Paste it into {host} to continue.' : 'Could not copy the prompt', { host: hostAppLabel(launchHostAgent) ?? '' }),
              copied ? 'info' : 'error',
              'feedback',
            )}
            selection={selection}
            permissionMode={permissionMode}
            followUpBehavior={followUpBehavior}
            onBack={onBack}
            onChangeRequestedMode={(mode, designModule) => {
              setDraftSeed(null);
              if (designModule !== undefined) onChangeRequestedMode?.(mode, designModule);
              else onChangeRequestedMode?.(mode);
            }}
            onPlayGame={(game, leaderboardOrigin) => void handlePlayGame(game, leaderboardOrigin ? { leaderboardOrigin } : undefined)}
            onDeployGame={game => void handleDeployGame(game)}
            onRemixGame={handleRemixGame}
            onSendGamePrompt={handleSendGamePrompt}
            latestRemixedGame={latestRemixedGame}
            onSurpriseMe={handleSurpriseMe}
            onPreloadGameFeed={() => { ArtifactBrowserPane.preload?.(); }}
            onRetryLoad={() => setChatRetry(value => value + 1)}
            onOpenSidebar={() => setSidebarOpen(true)}
            onToggleViewer={() => {
              if (viewerOpen) {
                closeViewer();
              } else {
                setAutomaticallyOpenedMotionId(null);
                setViewerOpen(true);
              }
            }}
            onRenameChat={title => (activeChat ? handleRename(activeChat.id, title) : undefined)}
            onChangeSelection={next => {
              userPickedEngineRef.current = true;
              setSelection(next);
            }}
            onChangePermissionMode={mode => void handleChangePermissionMode(mode)}
            onSend={handleSend}
            onUpdateQueued={handleUpdateQueued}
            onDeleteQueued={queueId => void handleDeleteQueued(queueId)}
            onSendQueuedNow={queueId => void handleSendQueuedNow(queueId)}
            onStop={() => void handleStop()}
            onApprove={(approvalId, accepted, alwaysAllow) => void handleApprove(approvalId, accepted, alwaysAllow)}
            onResourcesUploaded={refreshResources}
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={artifactId => void handleOpenArtifactId(artifactId)}
            onOpenChangedFile={handleOpenChangedFile}
            onPreviewAttachment={att => void handleOpenResource(att)}
            onOpenFilePath={handleOpenFilePath}
            onOpenWebUrl={url => void handleOpenWebUrl(url)}
            onCopyText={code => void handleCopyText(code)}
            onNotify={(msg, tone) => showToast(msg, tone === 'error' ? 'error' : 'info', 'feedback')}
            onRateTurn={handleRateTurn}
            onRunCommand={handleComposerCommand}
            onOpenAccountSettings={onOpenAccountSettings}
            onTriggerActionCard={card => void handleTriggerActionCard(card)}
            onResumeAfterAccount={handleResumeAfterAccount}
            onOpenActionCardSettings={handleOpenActionCardSettings}
            onOpenInDesignStudio={onOpenDesignProject}
            onOpenInMotionStudio={onOpenMotionProject}
            onOpenMotionEditor={onOpenMotionEditor}
            motionEditorDisabled={motionEditorDisabled}
            onStartMotionScenario={onStartMotionScenario}
            onOpenInAssets={onOpenAsset}
            onOpenInBrandKit={onOpenBrandKit}
            onOpenAgentSettings={onOpenAgentSettings}
            onOpenRuntimeSettings={openRuntimes}
            onOpenModelSettings={onOpenModelSettings}
            onOpenGameStudio={onOpenGameStudio ? () => onOpenGameStudio() : undefined}
            onOpenMcp={onOpenMcp}
            onError={message => showToast(message)}
          />
        </div>

      {viewerOpen && !viewerExpanded && !narrow && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t('Resize Artifact Viewer')}
          aria-valuemin={MIN_VIEWER_WIDTH}
          aria-valuemax={maxViewerWidth}
          aria-valuenow={effectiveViewerWidth ?? clampSuperAgentViewerWidth(560, containerWidth, getDockedSidebarWidth())}
          className="om-sa-resizer"
          onPointerDown={event => {
            event.preventDefault();
            startResize(event.clientX);
          }}
          onKeyDown={event => {
            const totalWidth = rootRef.current?.clientWidth ?? containerWidth;
            const dockedSidebar = getDockedSidebarWidth();
            const current = effectiveViewerWidth
              ?? Math.round(rootRef.current?.querySelector<HTMLElement>('.om-sa-viewer-slot')?.getBoundingClientRect().width || clampSuperAgentViewerWidth(560, totalWidth, dockedSidebar));
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              setViewerWidth(clampSuperAgentViewerWidth(current + 24, totalWidth, dockedSidebar));
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              setViewerWidth(clampSuperAgentViewerWidth(current - 24, totalWidth, dockedSidebar));
            }
          }}
        />
      )}

      {viewerOpen && !viewerExpanded && narrow && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={t('Resize Artifact Viewer height')}
          aria-controls={viewerPaneId}
          aria-valuemin={stackedViewer.min}
          aria-valuemax={stackedViewer.max}
          aria-valuenow={stackedViewer.value}
          className="om-sa-resizer om-sa-resizer--horizontal"
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            heightDragRef.current = {
              pointerId: event.pointerId,
              startY: event.clientY,
              startHeight: stackedViewer.value,
            };
          }}
          onPointerMove={event => {
            const drag = heightDragRef.current;
            if (drag?.pointerId !== event.pointerId) return;
            const height = drag.startHeight + drag.startY - event.clientY;
            setViewerHeight(stackedArtifactViewerHeight(containerHeight, height).value);
          }}
          onLostPointerCapture={event => {
            if (heightDragRef.current?.pointerId === event.pointerId) heightDragRef.current = null;
          }}
          onKeyDown={event => {
            const { key } = event;
            const { min, max, value } = stackedViewer;
            if (key === 'ArrowUp' || key === 'ArrowDown') {
              event.preventDefault();
              setViewerHeight(stackedArtifactViewerHeight(containerHeight, value + (key === 'ArrowUp' ? 24 : -24)).value);
            } else if (key === 'Home' || key === 'End') {
              event.preventDefault();
              setViewerHeight(key === 'Home' ? min : max);
            }
          }}
        />
      )}

      {viewerOpen && (
        <div
          id={viewerPaneId}
          className="om-sa-viewer-slot"
          style={viewerSizeStyle}
        >
          <Suspense fallback={<RouteSurfaceFallback compact />}>
            <ArtifactBrowserPane
              active={active}
              studioMode={viewerStudioMode}
              chatId={activeChat?.id ?? null}
              previewBrowserSessionId={previewBrowserSessionIdRef.current}
              localPreviewArtifactIds={localPreviewArtifactIds}
              chatRunning={activeChatRunning}
              workingDir={activeChat?.workingDir}
              artifacts={viewerArtifacts}
              openTabIds={openTabIds}
              activeTabId={activeTabId}
              collapseMotionProjectListOnOpen={activeTabId === automaticallyOpenedMotionId}
              expanded={viewerExpanded}
              workspaceItems={resourcesCatalog?.items ?? []}
              onSelectTab={id => void handleOpenArtifactId(id)}
              onCloseTab={handleCloseTab}
              onNewTab={() => setActiveTabId(NEW_VIEWER_TAB_ID)}
              onOpenWebUrl={url => void handleOpenWebUrl(url)}
              onOpenFilePath={handleOpenFilePath}
              onOpenArtifact={id => void handleOpenArtifactId(id)}
              onModelCatalogAction={openModelCatalogItem}
              onAskAgent={loadingChat || activeChat?.approvals?.length || activeChat?.id !== chatId ? undefined : (id, prompt) => {
                if (id !== routedChatIdRef.current) return;
                flushSync(() => setViewerExpanded(false));
                catalogComposerRef.current?.(id, prompt);
              }}
              onOpenResource={item => void handleOpenResource(item)}
              onToggleExpand={() => setViewerExpanded(v => !v)}
              onClosePane={closeViewer}
              onAttachArtifact={handleAttachArtifact}
              onUseGameInAgent={(artifact, overrides) => handleUseGameInAgent(artifact, overrides)}
              onSendGamePrompt={handleSendGamePrompt}
              pendingDeployArtifactId={pendingDeployArtifactId}
              onConsumeDeployRequest={() => setPendingDeployArtifactId(null)}
              pendingCodeFile={pendingCodeFile}
              onConsumePendingCodeFile={() => setPendingCodeFile(null)}
              onOpenAccountSettings={onOpenAccountSettings}
              onOpenActionCardSettings={handleOpenActionCardSettings}
              onAttachBrowserAnnotation={handleAttachBrowserAnnotation}
              onNotify={(msg, tone) => showToast(msg, tone === 'error' ? 'error' : 'info', 'feedback')}
              onOpenInDesignStudio={onOpenDesignProject}
              onOpenInMotionStudio={onOpenMotionProject}
              onOpenInGameStudio={onOpenGameStudio}
              onOpenInAssets={onOpenAsset}
              onOpenInBrandKit={onOpenBrandKit}
              gameFeed={viewerStudioMode === 'game' ? {
                currentGame: gameFeed.currentGame,
                nextGame: gameFeed.nextGame,
                nextGames: gameFeed.nextGames,
                previousGame: gameFeed.previousGame,
                canGoPrevious: gameFeed.canGoPrevious,
                totalPoolCount: gameFeed.totalPoolCount,
                transitionDirection: gameFeed.transitionDirection,
                cycledNotice: gameFeed.cycledNotice,
                onNextGame: () => {
                  const next = goNextFeedGame();
                  if (next) void handleSwitchFeedGame(next);
                },
                onPreviousGame: () => {
                  const prev = goPreviousFeedGame();
                  if (prev) void handleSwitchFeedGame(prev);
                },
                onSurpriseMe: handleSurpriseMe,
                onGameUpdated: updateGameRecord,
                leaderboardOrigin: activeLeaderboardOrigin && activeLeaderboardOrigin.gameId === gameFeed.currentGame?.id
                  ? { id: activeLeaderboardOrigin.id, data: activeLeaderboardOrigin.data }
                  : null,
              } : undefined}
              buildStartedAt={buildStartedAt}
              // Only a build running in this chat can be followed; a standalone preview has no chat to come back to.
              onPlayWhileBuilding={viewerStudioMode === 'game' && activeChat ? handlePlayWhileBuilding : undefined}
            />
          </Suspense>
        </div>
      )}
      {showBuildWaitBanner && buildWait && (
        <GameBuildWaitBanner
          phase={buildWait.phase}
          title={buildWait.title}
          startedAt={buildWait.startedAt}
          onBack={() => returnToBuiltGame(buildWait.phase === 'building' ? 'back_to_build' : 'play_built_game')}
          onDismiss={() => {
            reportGameClick('game_build_wait', 'dismiss_build_notice');
            writeBuildWait(null);
          }}
        />
      )}

      {inlineLightbox && (
        <Suspense fallback={null}>
          <LazySupportingAssetLightbox
            artifact={
              inlineLightbox.siblings.find(item => item.id === inlineLightbox.artifactId)
              ?? viewerArtifacts.find(item => item.id === inlineLightbox.artifactId)
              ?? null
            }
            siblings={inlineLightbox.siblings}
            onSelectSibling={id => setInlineLightbox(prev => (prev ? { ...prev, artifactId: id } : null))}
            onClose={() => setInlineLightbox(null)}
            onOpenArtifactId={id => void handleOpenArtifactId(id)}
            onNotify={(msg, tone) => showToast(msg, tone === 'error' ? 'error' : 'info', 'feedback')}
            onOpenInAssets={onOpenAsset}
          />
        </Suspense>
      )}

      <Dialog.Root open={feedbackOpen} onOpenChange={setFeedbackOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="om-sa-feedback-backdrop" />
          <Dialog.Popup className="om-sa-feedback-dialog" aria-label={t('Session feedback')}>
            <div className="om-sa-feedback-head">
              <Dialog.Title className="om-sa-feedback-title">{t('Session feedback')}</Dialog.Title>
              <IconButton
                variant="plain"
                aria-label={t('Close')}
                onClick={() => setFeedbackOpen(false)}
                icon={<RemixIcon name="close-line" size={16} />}
              />
            </div>

            <div className="om-sa-feedback-ratings" role="radiogroup" aria-label={t('Feedback type')}>
              {(
                [
                  { id: 'positive', label: t('Helpful'), icon: 'thumb-up-line' },
                  { id: 'negative', label: t('Issue'), icon: 'thumb-down-line' },
                  { id: 'note', label: t('Note'), icon: 'chat-1-line' },
                ] as const
              ).map(opt => (
                <Button
                  key={opt.id}
                  variant="plain"
                  type="button"
                  role="radio"
                  aria-checked={feedbackRating === opt.id}
                  data-selected={feedbackRating === opt.id || undefined}
                  className="om-sa-feedback-pill"
                  onClick={() => setFeedbackRating(opt.id)}
                >
                  <RemixIcon name={opt.icon} size={14} />
                  <span>{opt.label}</span>
                </Button>
              ))}
            </div>

            <textarea
              className="om-sa-feedback-input"
              rows={4}
              value={feedbackNote}
              placeholder={t('Share what worked well or what went wrong in this session…')}
              onChange={event => setFeedbackNote(event.target.value)}
              onKeyDown={event => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void handleSubmitFeedback();
                }
              }}
            />

            {activeChat && (
              <label className="om-sa-feedback-check">
                <input
                  type="checkbox"
                  checked={feedbackIncludeLogs}
                  onChange={event => setFeedbackIncludeLogs(event.target.checked)}
                />
                <span>{t('Include current session log for debugging')}</span>
              </label>
            )}

            <div className="om-sa-feedback-actions">
              {activeChat && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-feedback-export-btn"
                  onClick={handleExportSessionLogs}
                >
                  <RemixIcon name="download-2-line" size={14} />
                  <span>{t('Download log ZIP')}</span>
                </Button>
              )}
              <div className="om-sa-feedback-actions-right">
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-feedback-cancel-btn"
                  onClick={() => setFeedbackOpen(false)}
                >
                  {t('Cancel')}
                </Button>
                <Button
                  variant="primary"
                  type="button"
                  disabled={!feedbackNote.trim() || feedbackSubmitting}
                  onClick={() => void handleSubmitFeedback()}
                >
                  {feedbackSubmitting ? t('Saving…') : t('Submit feedback')}
                </Button>
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
