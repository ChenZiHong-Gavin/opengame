import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Suspense, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { designRoutes, findDesignScenario, isDesignScenario } from '../../../shared/design-project';
import { designClient } from '../design/designClient';
import { isReadyBuiltInTemplate, type GameCard } from '../../../shared/game-contract';
import type { GatewayStatus, Model } from '../../../shared/gateway';
import type { LocalAgent } from '../../../shared/local-agents';
import {
  modeToSuperAgentIntent,
  superAgentChatPresentation,
  superAgentIntentMeta,
  type SuperAgentActionCard,
  type SuperAgentArtifact,
  type SuperAgentChat,
  type SuperAgentChatSummary,
  type SuperAgentContextTag,
  type SuperAgentDesignModuleId,
  type SuperAgentEngine,
  type SuperAgentFileOperation,
  type SuperAgentFollowUpMode,
  type SuperAgentMessage,
  type SuperAgentPermissionMode,
  type SuperAgentPromptSegment,
  type SuperAgentQueuedMessage,
  type SuperAgentResourceAttachment,
  type SuperAgentResourceCounts,
} from '../../../shared/super-agent';
import { OpenDesignLoadingMark } from '../components/ui/OpenDesignLoadingMark';
import { Popover } from '../components/ui/Popover';
import { Select } from '../components/ui/Select';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { GameRemixChatNote } from './GameRemixChatNote';
import { getRemixState } from '../motion/game/gameSkins';
import { DockableModeComposer, type DockableComposerHandle } from './DockableModeComposer';
import { uploadSuperAgentFile } from './superAgentClient';
import {
  ComposerMentionMenu,
  mapResourceTabToMentionCategory,
  type ComposerCommandId,
  type ComposerMentionMenuHandle,
  type ComposerMentionMenuSource,
  type MentionMenuCategory,
} from './ComposerMentionMenu';
import {
  ComposerPromptEditor,
  type ComposerMentionTrigger,
  type ComposerPromptEditorHandle,
  type ComposerSnapshot,
} from './ComposerPromptEditor';
import {
  getStudioPromptStarters,
  getStudioRandomInspirations,
  pickNextRandomInspiration,
  resolvePromptStarterStudio,
  type StudioPromptStarter,
} from './studioPromptStarters';
import guideHandUrl from '../motion/game/art/guide-hand.webp';
import {
  communityRemixPrompt,
  composeBrief,
  coverUrl,
  gameApi,
  genreLabels,
  genrePlaceholders,
  rememberInstruction,
  settingLabels,
  styleLabels,
} from '../motion/game/gameCatalog';
import {
  buildGameContextTags,
  buildGameHiddenInstructions,
  buildGameUserPrompt,
  isBuiltInTemplateCopyInstruction,
  planRemixCopySend,
  localizedGameTitle,
  matchesDefaultGameDescription,
  toGameArtifact,
  toGameResourceAttachment,
} from '../motion/game/gameSuperAgent';
import { isExternalEmbedRemixBlocked } from '../motion/game/externalPlayableGames';
import { reportGameCreate, type LeaderboardOrigin } from '../motion/game/gameTracking';
import { gatewayRequest } from '../motion/gatewayClient';
import { inspectBridgeAgent, notifyRuntimesChanged } from '../motion/useAgentRuntimes';
import { notifyAgentsChanged } from '../motion/useLocalAgents';
import { AgentLaunchDialog } from '../motion/AgentSettings';
import { WorkspaceBack } from '../motion/WorkspaceBack';
import { AgentModelPicker } from './AgentModelPicker';
import { ExternalHandoffReadyPanel, ExternalMcpHandoffPanel } from './ExternalMcpHandoffPanel';
import { GameStudioEntry } from './GameStudioEntry';
import { HostAppHandoff } from './HostAppHandoff';
import { hostAppLabel } from '../../../shared/host-default-agent';
import { compactDirLabel, isInternalManagedStorageDir } from './changedFilePaths';
import type { AccountHandoffResume } from './useAccountHandoff';
import type { SuperAgentTurnFeedbackSubmit } from './ExecutionTimeline';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { preloadableLazyWithChunkReload } from '../utils/chunkReload';

const LazyExecutionTimeline = preloadableLazyWithChunkReload(() =>
  Promise.all([
    import('./ExecutionTimeline'),
    ensureActiveLocaleNamespaces(['assets']).catch(() => {}),
  ]).then(([module]) => ({ default: module.ExecutionTimeline })),
);
const LazyApprovalCard = preloadableLazyWithChunkReload(() =>
  Promise.all([
    import('./ExecutionTimeline'),
    ensureActiveLocaleNamespaces(['assets']).catch(() => {}),
  ]).then(([module]) => ({ default: module.ApprovalCard })),
);

function SuspenseMountSignal({ onMount }: { onMount: () => void }) {
  const onMountRef = useRef(onMount);
  onMountRef.current = onMount;
  useEffect(() => {
    onMountRef.current();
  }, []);
  return null;
}
import {
  ResourceThumbImage,
  resourceIcon,
  resourceImagePreviewUrl,
  resourceKey,
  type ResourceCategoryTab,
} from './ResourcePickerDialog';
import {
  findSuperAgentMode,
  ModeResourceShowcase,
  type PickPromptMeta,
  type SuperAgentCreationModeId,
} from './ModeResourceShowcase';
import {
  buildModeContextTags,
  buildModeHiddenDirective,
  DEFAULT_MODE_COMPOSER_OPTIONS,
  designScenarioOptionsPatch,
  formatModePromptPrefix,
  getModeComposerPlaceholder,
  ModeComposerControls,
  ModeComposerTopBar,
  effectiveGameOrientation,
  isPlayableAd,
  withoutImplicitPlayableAd,
  researchDesignScenario,
  visualizationDesignScenario,
  type MediaPromptExtra,
  type ModeComposerOptions,
} from './ModeComposerControls';
import { CreationHome } from './CreationHome';

const PRIMARY_PROJECT_ARTIFACT_KINDS = new Set<SuperAgentArtifact['kind']>([
  'game-project',
  'design-project',
  'motion-project',
]);

/**
 * Selects the primary deliverable for follow-up composer copy.
 * Prioritizes primary project deliverables over supporting generated media,
 * falling back to media/other deliverables when no primary project exists.
 */
export function selectPrimaryDeliverableArtifact(
  artifacts: readonly SuperAgentArtifact[],
): SuperAgentArtifact | undefined {
  for (let i = artifacts.length - 1; i >= 0; i -= 1) {
    if (PRIMARY_PROJECT_ARTIFACT_KINDS.has(artifacts[i].kind)) {
      return artifacts[i];
    }
  }
  for (let i = artifacts.length - 1; i >= 0; i -= 1) {
    const kind = artifacts[i].kind;
    if (kind !== 'workspace-file' && kind !== 'web' && kind !== 'model-catalog') {
      return artifacts[i];
    }
  }
  return undefined;
}

export function resolveCreationModeEntry(
  mode: SuperAgentCreationModeId | null,
  designModule?: SuperAgentDesignModuleId | null,
): { modeId: SuperAgentCreationModeId | null; optionsPatch?: Partial<ModeComposerOptions> } {
  if (mode === 'design') {
    if (designModule && isDesignScenario(designModule)) {
      return { modeId: 'design', optionsPatch: designScenarioOptionsPatch(designModule) };
    }
    return { modeId: 'design', optionsPatch: { designFormat: 'image', imageScene: 'text-to-image' } };
  }
  if (mode === 'website') {
    return { modeId: 'design', optionsPatch: designScenarioOptionsPatch('prototype') };
  }
  if (mode === 'deck') {
    return { modeId: 'design', optionsPatch: designScenarioOptionsPatch('deck') };
  }
  if (mode === 'document') {
    return { modeId: 'design', optionsPatch: designScenarioOptionsPatch('document') };
  }
  if (mode === 'image') {
    return { modeId: 'design', optionsPatch: { designFormat: 'image', imageScene: 'text-to-image' } };
  }
  if (mode === 'motion') {
    return { modeId: 'motion', optionsPatch: { motionEngine: DEFAULT_MODE_COMPOSER_OPTIONS.motionEngine } };
  }
  if (mode === 'media') {
    return { modeId: 'media', optionsPatch: { mediaSubMode: DEFAULT_MODE_COMPOSER_OPTIONS.mediaSubMode } };
  }
  if (mode === 'audio') {
    return {
      modeId: 'audio',
      optionsPatch: {
        audioType: DEFAULT_MODE_COMPOSER_OPTIONS.audioType,
        audioModelId: DEFAULT_MODE_COMPOSER_OPTIONS.audioModelId,
      },
    };
  }
  return { modeId: mode };
}

const COMPOSER_MODES = (['research', 'visualization', 'coding', 'motion', 'audio', 'media'] satisfies SuperAgentCreationModeId[])
  .map(findSuperAgentMode)
  .filter(mode => mode !== null);

export type AgentSelection = {
  runtimeId?: string;
  engine: SuperAgentEngine;
  model: string;
  reasoning: string;
};

type MinimalFsEntry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => { readEntries: (success: (entries: MinimalFsEntry[]) => void, error?: (err: unknown) => void) => void };
};

async function collectDroppedFiles(dataTransfer: DataTransfer | null): Promise<File[]> {
  if (!dataTransfer) return [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entryGetters = items
    .map(item => (typeof (item as unknown as { webkitGetAsEntry?: () => MinimalFsEntry | null }).webkitGetAsEntry === 'function'
      ? (item as unknown as { webkitGetAsEntry: () => MinimalFsEntry | null }).webkitGetAsEntry()
      : null))
    .filter((entry): entry is MinimalFsEntry => Boolean(entry));

  if (entryGetters.length > 0) {
    const collected: File[] = [];
    const maxFiles = 30;
    const readEntry = async (entry: MinimalFsEntry, prefix = ''): Promise<void> => {
      if (collected.length >= maxFiles) return;
      if (entry.isFile && typeof entry.file === 'function') {
        const file = await new Promise<File | null>(resolve => {
          entry.file!(f => resolve(f), () => resolve(null));
        });
        if (file) {
          const nextName = prefix ? `${prefix}/${file.name}` : file.name;
          collected.push(nextName !== file.name ? new File([file], nextName, { type: file.type, lastModified: file.lastModified }) : file);
        }
        return;
      }
      if (entry.isDirectory && typeof entry.createReader === 'function') {
        const reader = entry.createReader();
        const dirPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        while (collected.length < maxFiles) {
          const batch = await new Promise<MinimalFsEntry[]>(resolve => {
            reader.readEntries(entries => resolve(entries), () => resolve([]));
          });
          if (!batch.length) break;
          for (const child of batch) {
            if (collected.length >= maxFiles) break;
            await readEntry(child, dirPrefix);
          }
        }
      }
    };
    for (const entry of entryGetters) {
      if (collected.length >= maxFiles) break;
      await readEntry(entry);
    }
    if (collected.length > 0) return collected;
  }

  return dataTransfer.files ? Array.from(dataTransfer.files).slice(0, 30) : [];
}


/** True when composer game parameters differ from a game's own genre, style, setting or layout. */
function gameOptionsDifferFrom(
  options: { gameGenre?: GameCard['genre'] | null; gameStyle?: GameCard['style'] | null; gameSetting?: GameCard['setting'] | null; gameOrientation?: GameCard['orientation'] | null },
  game: GameCard,
): boolean {
  return Boolean(
    (options.gameGenre && options.gameGenre !== game.genre)
    || (options.gameStyle && options.gameStyle !== game.style)
    || (options.gameSetting && options.gameSetting !== game.setting)
    || (options.gameOrientation && options.gameOrientation !== (game.orientation ?? 'landscape')),
  );
}

/**
 * True when the selected Agent runtime/engine is ready enough to pre-scaffold a workspace project
 * before starting Turn 1. When an engine is offline, uninstalled, or known signed-out, skip
 * pre-scaffolding so Studio does not create zombie empty drafts or emit false game_create_result events.
 */
export function canPreScaffoldForEngine(input: {
  runtimeOnline: boolean;
  agents: readonly Pick<LocalAgent, 'id' | 'installed' | 'auth'>[];
  engine: SuperAgentEngine;
}): boolean {
  if (!input.runtimeOnline) return false;
  if (input.agents.length === 0) return true;
  const selected = input.agents.find(item => item.id === input.engine);
  if (!selected) return false;
  if (!selected.installed) return false;
  if (selected.auth === 'signed-out') return false;
  return true;
}

export function ConversationStream({
  catalogComposerRef,
  active = true,
  chat,
  homeVisit = 0,
  conversations = [],
  activeArtifacts = [],
  requestedMode = null,
  requestedDesignModule = null,
  browseGameTemplates = false,
  isGameStudioRoute = false,
  playingGameId = null,
  externalMirrorGame = null,
  takingOverExternalGame = false,
  onTakeOverExternalGame,
  onOpenExternalMirrorPreview,
  loading,
  loadFailed,
  sending,
  sidebarOpen,
  viewerOpen,
  activeViewerArtifactId = null,
  counts,
  attachments,
  draftSeed = null,
  gameTemplateSeed = null,
  agents,
  agentsLoaded = true,
  runtimes,
  localDirectAvailable = true,
  launchHostAgent = null,
  onHostPromptCopied,
  selection,
  permissionMode,
  followUpBehavior = 'steer',
  onBack,
  onChangeRequestedMode,
  onPlayGame,
  onDeployGame,
  onRemixGame,
  onSendGamePrompt,
  latestRemixedGame = null,
  onSurpriseMe,
  onPreloadGameFeed,
  onRetryLoad,
  onOpenSidebar,
  onToggleViewer,
  onRenameChat,
  onChangeSelection,
  onChangePermissionMode,
  onSend,
  onUpdateQueued,
  onDeleteQueued,
  onSendQueuedNow,
  onStop,
  onApprove,
  onResourcesUploaded,
  onAttachmentsChange,
  onOpenArtifactId,
  onOpenChangedFile,
  onPreviewAttachment,
  onOpenFilePath,
  onOpenWebUrl,
  onCopyText,
  onNotify,
  onRateTurn,
  onRunCommand,
  onOpenAccountSettings,
  onTriggerActionCard,
  onResumeAfterAccount,
  onOpenActionCardSettings,
  onOpenInDesignStudio,
  onOpenInMotionStudio,
  onOpenMotionEditor,
  motionEditorDisabled = false,
  onStartMotionScenario,
  onOpenInAssets,
  onOpenInBrandKit,
  onOpenAgentSettings,
  onOpenRuntimeSettings,
  onOpenModelSettings,
  onOpenGameStudio,
  onOpenMcp,
  onError,
}: {
  active?: boolean;
  catalogComposerRef?: Ref<(conversationId: string, prompt: string) => void>;
  chat: SuperAgentChat | null;
  conversations?: SuperAgentChatSummary[];
  activeArtifacts?: SuperAgentArtifact[];
  requestedMode?: SuperAgentCreationModeId | null;
  homeVisit?: number;
  requestedDesignModule?: SuperAgentDesignModuleId | null;
  browseGameTemplates?: boolean;
  isGameStudioRoute?: boolean;
  playingGameId?: string | null;
  externalMirrorGame?: GameCard | null;
  takingOverExternalGame?: boolean;
  onTakeOverExternalGame?: (game: GameCard) => void;
  onOpenExternalMirrorPreview?: () => void;
  loading: boolean;
  loadFailed: boolean;
  sending: boolean;
  sidebarOpen: boolean;
  viewerOpen: boolean;
  activeViewerArtifactId?: string | null;
  counts: SuperAgentResourceCounts | null;
  attachments: SuperAgentResourceAttachment[];
  draftSeed?: {
    id: number;
    text: string;
    hiddenInstructions?: string;
    contextTags?: SuperAgentContextTag[];
    mode?: SuperAgentCreationModeId;
    designModule?: SuperAgentDesignModuleId;
  } | null;
  gameTemplateSeed?: { id: number; game: GameCard } | null;
  agents: LocalAgent[];
  agentsLoaded?: boolean;
  runtimes?: AgentRuntimeInfo[];
  localDirectAvailable?: boolean;
  /** The app (host_agent bucket) whose MCP call opened this page, when known. */
  launchHostAgent?: string | null;
  onHostPromptCopied?: (copied: boolean) => void;
  selection: AgentSelection;
  permissionMode: SuperAgentPermissionMode;
  followUpBehavior?: SuperAgentFollowUpMode;
  onBack?: () => void;
  onChangeRequestedMode?: (mode: SuperAgentCreationModeId | null, designModule?: SuperAgentDesignModuleId | null) => void;
  onPlayGame?: (game: GameCard, leaderboardOrigin?: LeaderboardOrigin) => void;
  onDeployGame?: (game: GameCard) => void;
  onRemixGame?: (game: GameCard) => void | Promise<GameCard | null | void>;
  /** Sends a ready-made edit request about one game, attaching that game whatever the draft holds. */
  onSendGamePrompt?: (artifact: SuperAgentArtifact, prompt: string) => Promise<boolean>;
  latestRemixedGame?: GameCard | null;
  onSurpriseMe?: () => void;
  onPreloadGameFeed?: () => void;
  onRetryLoad: () => void;
  onOpenSidebar: () => void;
  onToggleViewer: () => void;
  onRenameChat: (title: string) => Promise<void> | void;
  onChangeSelection: (next: AgentSelection) => void;
  onChangePermissionMode: (next: SuperAgentPermissionMode) => void;
  onSend: (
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
      keepDraftAttachments?: boolean;
      engine?: SuperAgentEngine;
    },
  ) => Promise<boolean>;
  onUpdateQueued?: (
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
  ) => Promise<boolean>;
  onDeleteQueued?: (queueId: string) => Promise<void> | void;
  onSendQueuedNow?: (queueId: string) => Promise<void> | void;
  onStop: () => void;
  onApprove: (approvalId: string, accepted: boolean, alwaysAllow?: boolean) => void;
  onResourcesUploaded?: () => void;
  onAttachmentsChange: (next: SuperAgentResourceAttachment[]) => void;
  onOpenArtifactId: (artifactId: string) => void;
  onOpenChangedFile?: (file: SuperAgentFileOperation) => void;
  onPreviewAttachment: (attachment: SuperAgentResourceAttachment) => void;
  onOpenFilePath?: (filePath: string, label?: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onCopyText: (text: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onRateTurn?: (input: SuperAgentTurnFeedbackSubmit) => Promise<void> | void;
  onRunCommand?: (command: ComposerCommandId) => void;
  onOpenAccountSettings?: () => void;
  onTriggerActionCard?: (card: SuperAgentActionCard) => void;
  onResumeAfterAccount?: AccountHandoffResume;
  onOpenActionCardSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  onOpenInDesignStudio?: (projectId: string) => void;
  onOpenInMotionStudio?: (projectId: string) => void;
  onOpenMotionEditor?: () => void;
  motionEditorDisabled?: boolean;
  onStartMotionScenario?: () => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
  onOpenInBrandKit?: (kitId?: string) => void;
  onOpenAgentSettings: () => void;
  onOpenRuntimeSettings?: () => void;
  onOpenModelSettings?: () => void;
  onOpenGameStudio?: () => void;
  onOpenMcp: () => void;
  onError: (message: string) => void;
}) {
  /** Per conversation: the last game its remix note followed (see the note below the timeline). */
  const lastNoteGameRef = useRef(new Map<string, string>());
  /** A share asked for from the remix note while its game was not in the viewer. */
  const pendingShareRef = useRef<{ chatId: string; artifactId: string; at: number } | null>(null);
  useEffect(() => {
    const pending = pendingShareRef.current;
    if (!pending) return;
    // Another conversation or another artifact took over, or it never came: drop the request.
    if (pending.chatId !== chat?.id || Date.now() - pending.at > 5000) { pendingShareRef.current = null; return; }
    if (activeViewerArtifactId !== pending.artifactId) return;
    let timer = 0;
    const tryShare = () => {
      if (pendingShareRef.current !== pending) return;
      const trigger = document.querySelector<HTMLButtonElement>('.om-sa-viewer-toolbar .om-sa-share-trigger');
      if (trigger) { pendingShareRef.current = null; trigger.click(); }
      else if (Date.now() - pending.at < 5000) timer = window.setTimeout(tryShare, 100);
      else pendingShareRef.current = null;
    };
    timer = window.setTimeout(tryShare, 50);
    return () => window.clearTimeout(timer);
  }, [activeViewerArtifactId, chat?.id]);
  const { t, locale } = useI18n();
  const [text, setText] = useState('');
  const [segments, setSegments] = useState<SuperAgentPromptSegment[]>([]);
  const [inlineMentions, setInlineMentions] = useState<SuperAgentResourceAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const cancelRenameRef = useRef(false);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [mentionMenuSource, setMentionMenuSource] = useState<ComposerMentionMenuSource>('plus');
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionCategory, setMentionCategory] = useState<MentionMenuCategory>('all');
  const mentionMenuOpenRef = useRef(mentionMenuOpen);
  mentionMenuOpenRef.current = mentionMenuOpen;
  const mentionMenuSourceRef = useRef(mentionMenuSource);
  mentionMenuSourceRef.current = mentionMenuSource;
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const prevInlineKeysRef = useRef<Set<string>>(new Set());
  const prevChatIdRef = useRef<string | undefined>(chat?.id);
  const autoFocusedHandoffRef = useRef<string | null>(null);
  useEffect(() => {
    if (!active || !chat?.id || !chat.externalHandoff || chat.messages.length > 0) return;
    setActiveModeId(null);
    if (autoFocusedHandoffRef.current === chat.id) return;
    autoFocusedHandoffRef.current = chat.id;
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [active, chat?.id, chat?.externalHandoff, chat?.messages.length]);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [headerModelMenuOpen, setHeaderModelMenuOpen] = useState(false);
  const [approvalMenuOpen, setApprovalMenuOpen] = useState(false);
  const [browsingEngine, setBrowsingEngine] = useState<SuperAgentEngine>(selection.engine);
  const [inspectingEngine, setInspectingEngine] = useState<SuperAgentEngine | null>(null);
  const inspectedEnginesRef = useRef<Set<SuperAgentEngine>>(new Set());
  const initialResolvedMode = resolveCreationModeEntry(requestedMode, requestedDesignModule);
  const [activeModeId, setActiveModeId] = useState<SuperAgentCreationModeId | null>(() => initialResolvedMode.modeId);
  const previousRequestedMode = useRef(requestedMode);
  const previousHomeVisit = useRef(homeVisit);
  const [modeOptions, setModeOptions] = useState<ModeComposerOptions>(() => ({
    ...DEFAULT_MODE_COMPOSER_OPTIONS,
    ...initialResolvedMode.optionsPatch,
  }));
  const [scaffoldingGame, setScaffoldingGame] = useState(false);
  const [pendingSubmission, setPendingSubmission] = useState<{
    id: string;
    text: string;
    segments?: SuperAgentPromptSegment[];
    attachments: SuperAgentResourceAttachment[];
    contextTags?: SuperAgentContextTag[];
    startedAt: number;
  } | null>(null);
  const [previewingChipKey, setPreviewingChipKey] = useState<string | null>(null);
  const mediaModelsRef = useRef<Model[]>([]);
  const mediaRoutesRef = useRef<GatewayStatus['routes']>({});
  const mediaProvidersRef = useRef<GatewayStatus['providers']>([]);
  const sampleReferenceCacheRef = useRef<Map<string, SuperAgentResourceAttachment>>(new Map());
  const autoSampleKeyRef = useRef<string | null>(null);
  const sampleAttachSeqRef = useRef(0);
  const pendingSampleUploadRef = useRef<Promise<void> | null>(null);
  const submittingRef = useRef(false);
  const activeMode = findSuperAgentMode(activeModeId);
  const isExternalMirrorView = Boolean(!chat && !pendingSubmission && externalMirrorGame && !loading && !loadFailed);
  const headerPresentation = chat ? superAgentChatPresentation(chat) : {
    intent: activeMode?.id === 'design' && modeOptions.designFormat === 'image'
      ? 'image' as const
      : modeToSuperAgentIntent(activeMode?.id),
    designScenario: activeMode?.id === 'design' && modeOptions.designFormat === 'html' ? modeOptions.designScenario : undefined,
    isGeneratedVideo: (activeMode?.id === 'motion' && modeOptions.motionEngine === 'video-model')
      || (activeMode?.id === 'media' && modeOptions.mediaSubMode === 'video'),
  };
  const headerIntentMeta = superAgentIntentMeta(headerPresentation.intent, headerPresentation);
  const isGameHeader = headerPresentation.intent === 'game';
  const isDesignHeader = activeMode?.id === 'design' || headerPresentation.intent === 'design';
  const isMotionHeader = activeMode?.id === 'motion' || (headerPresentation.intent === 'video' && !headerPresentation.isGeneratedVideo);
  const showHeaderModelPicker = !isGameHeader && !isDesignHeader && !isMotionHeader && !isExternalMirrorView;
  const headerIntentIcon = !isGameHeader && (
    <span
      className="om-sa-stream-title-icon"
      data-tone={headerIntentMeta.tone}
      title={t(headerIntentMeta.label)}
      aria-hidden="true"
    >
      <RemixIcon name={headerIntentMeta.icon} size={15} />
    </span>
  );
  const modeOptionsRef = useRef<ModeComposerOptions>(modeOptions);
  modeOptionsRef.current = modeOptions;
  const layoutBeforeMoneyModeRef = useRef<ModeComposerOptions['gameOrientation']>(null);
  const gameExampleDraftRef = useRef<string | null>(null);
  const [templateRevision, setTemplateRevision] = useState(0);
  const [remixBorderGlow, setRemixBorderGlow] = useState(false);
  const ignoreRemixFocusUntilRef = useRef(0);
  const triggerRemixAttention = useCallback(() => {
    // Ignore the immediate programmatic focusModeComposer() call triggered alongside Remix so
    // the flowing border stays visible until the user actually hovers, clicks, types, or focuses it.
    ignoreRemixFocusUntilRef.current = Date.now() + 300;
    setTemplateRevision(value => value + 1);
    setRemixBorderGlow(true);
  }, []);
  const handleApplyTemplate = useCallback((options?: { remix?: boolean }) => {
    if (options?.remix) {
      triggerRemixAttention();
      return;
    }
    setTemplateRevision(value => value + 1);
  }, [triggerRemixAttention]);
  const dismissRemixGlow = useCallback(() => {
    setRemixBorderGlow(prev => (prev ? false : prev));
  }, []);
  const handleComposerFocusCapture = useCallback(() => {
    if (Date.now() < ignoreRemixFocusUntilRef.current) return;
    dismissRemixGlow();
  }, [dismissRemixGlow]);
  const [autoSendPromptTick, setAutoSendPromptTick] = useState(0);
  const updateModeOptions = useCallback((patch: Partial<ModeComposerOptions>) => {
    const current = modeOptionsRef.current;
    if (patch.gamePlayableAd === true && !current.gamePlayableAd) {
      layoutBeforeMoneyModeRef.current = current.gameOrientation;
      patch = { gameOrientation: 'portrait', ...patch };
    } else if (patch.gamePlayableAd === false && current.gamePlayableAd) {
      patch = { gameOrientation: layoutBeforeMoneyModeRef.current, ...patch };
      layoutBeforeMoneyModeRef.current = null;
    }
    setModeOptions(prev => {
      const next = { ...prev, ...patch };
      modeOptionsRef.current = next;
      return next;
    });
  }, []);
  const enterMode = useCallback((
    mode: SuperAgentCreationModeId | null,
    designModule?: SuperAgentDesignModuleId | null,
    extraOptions?: Partial<ModeComposerOptions>,
  ) => {
    const resolved = resolveCreationModeEntry(mode, designModule);
    setActiveModeId(resolved.modeId);
    if (resolved.modeId !== 'game') setRemixBorderGlow(false);
    const mergedPatch = {
      ...(resolved.optionsPatch ?? {}),
      ...(extraOptions ?? {}),
    };
    if (Object.keys(mergedPatch).length > 0) {
      updateModeOptions(mergedPatch);
    }
  }, [updateModeOptions]);
  const handleCatalogChange = useCallback((cat: {
    models: Model[];
    routes: GatewayStatus['routes'];
    providers?: GatewayStatus['providers'];
  }) => {
    mediaModelsRef.current = cat.models;
    mediaRoutesRef.current = cat.routes;
    mediaProvidersRef.current = cat.providers ?? [];
  }, []);

  useEffect(() => {
    setBrowsingEngine(selection.engine);
  }, [selection.engine]);

  const appliedDraftSeedRef = useRef<number | null>(null);
  const pendingHiddenInstructionsRef = useRef<string | undefined>(undefined);
  const pendingContextTagsRef = useRef<SuperAgentContextTag[] | undefined>(undefined);
  // Set when a draft seed lands in this commit, so a chat switch committed alongside it (a new-chat handoff
  // leaving an open conversation) does not clear the prefill. Reset after every commit's effects.
  const seededThisCommitRef = useRef(false);
  useEffect(() => {
    if (!draftSeed || appliedDraftSeedRef.current === draftSeed.id) return;
    appliedDraftSeedRef.current = draftSeed.id;
    seededThisCommitRef.current = true;
    setText(draftSeed.text);
    setSegments([]);
    setInlineMentions([]);
    prevInlineKeysRef.current = new Set();
    composerRef.current?.setPlainText(draftSeed.text);
    pendingHiddenInstructionsRef.current = draftSeed.hiddenInstructions?.trim() || undefined;
    pendingContextTagsRef.current = draftSeed.contextTags?.length ? draftSeed.contextTags : undefined;
    setModeOptions(prev => (prev.gameTemplate ? { ...prev, gameTemplate: null } : prev));
    if (draftSeed.mode && !chat?.messages.length) {
      enterMode(draftSeed.mode, draftSeed.designModule);
    } else if (!draftSeed.mode) {
      setActiveModeId(null);
    }
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [draftSeed, chat?.messages.length, enterMode]);

  useEffect(() => {
    if (!active || !showHeaderModelPicker) setHeaderModelMenuOpen(false);
    if (!active) {
      setMentionMenuOpen(false);
      setModelMenuOpen(false);
      setApprovalMenuOpen(false);
      setPreviewingChipKey(null);
    }
  }, [active, showHeaderModelPicker]);

  useEffect(() => {
    if (previewingChipKey && !attachments.some(att => resourceKey(att) === previewingChipKey)) {
      setPreviewingChipKey(null);
    }
  }, [attachments, previewingChipKey]);
  const listRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const mentionMenuRef = useRef<ComposerMentionMenuHandle>(null);
  const composerRef = useRef<ComposerPromptEditorHandle>(null);
  const dockRef = useRef<DockableComposerHandle>(null);
  // A single portal keeps the Lexical editor, mentions and undo history alive as its placement changes.
  const [composerHost] = useState(() => {
    const host = document.createElement('div');
    host.className = 'om-sa-composer-placement';
    return host;
  });
  const mountComposer = useCallback((node: HTMLDivElement | null) => {
    if (node) node.appendChild(composerHost);
  }, [composerHost]);
  const focusEditor = useCallback(() => composerRef.current?.focus(), []);
  const focusModeComposer = useCallback(() => {
    if (dockRef.current) dockRef.current.focus();
    else focusEditor();
  }, [focusEditor]);
  const composerShellRef = useRef<HTMLDivElement>(null);
  const getGameRemixPrompt = useCallback((game: GameCard) => (
    t('Make a game based on {title}.', { title: localizedGameTitle(game, locale) })
  ), [locale, t]);
  const setGameExampleDraft = useCallback((next: string) => {
    const draft = composerRef.current?.getSnapshot();
    const current = draft?.text ?? text;
    if (draft?.mentions.length || (current.trim() && current !== gameExampleDraftRef.current) || current === next) return;
    gameExampleDraftRef.current = next || null;
    setText(next);
    composerRef.current?.setPlainText(next);
  }, [text]);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, []);

  const activeRuntime = useMemo(() => {
    if (!runtimes?.length) return undefined;
    return runtimes.find(rt => rt.id === selection.runtimeId)
      ?? runtimes.find(rt => rt.status === 'online')
      ?? runtimes[0];
  }, [runtimes, selection.runtimeId]);

  const effectiveAgents = activeRuntime ? activeRuntime.agents : agents;
  const runtimeOnline = !activeRuntime || (activeRuntime.status !== 'offline' && activeRuntime.status !== 'disabled');

  const runnableEngines = useMemo(
    () => (runtimeOnline ? effectiveAgents.filter(item => item.installed && item.auth !== 'signed-out') : []),
    [effectiveAgents, runtimeOnline],
  );
  const activeAgent = effectiveAgents.find(item => item.id === selection.engine) ?? effectiveAgents[0];
  // Sign-in failure recovery: name the Agent, show its terminal sign-in command, offer ready alternatives.
  const failedAuthEngine = chat?.state === 'failed' && chat.errorCode === 'AUTH_ERROR' ? chat.engine : undefined;
  const failedAuthAgent = failedAuthEngine ? effectiveAgents.find(item => item.id === failedAuthEngine) : undefined;
  const authRecovery = useMemo(() => {
    if (!failedAuthEngine) return undefined;
    const localAgent = failedAuthAgent as LocalAgent | undefined;
    const localDirect = !activeRuntime || activeRuntime.kind === 'local-direct';
    return {
      agentLabel: failedAuthAgent?.label ?? failedAuthEngine,
      ...(localDirect && localAgent?.bin && localAgent.loginArgs?.length
        ? { loginCommand: [localAgent.bin, ...localAgent.loginArgs].join(' ') }
        : {}),
      ...(localAgent?.loginHint ? { loginHint: localAgent.loginHint } : {}),
      alternatives: runnableEngines
        .filter(item => item.id !== failedAuthEngine)
        .map(item => ({ id: item.id, label: item.label })),
    };
  }, [activeRuntime, failedAuthAgent, failedAuthEngine, runnableEngines]);
  const signInTarget = failedAuthAgent && (!activeRuntime || activeRuntime.kind === 'local-direct') && (failedAuthAgent as LocalAgent).bin
    ? failedAuthAgent as LocalAgent
    : undefined;
  const [signInAgentId, setSignInAgentId] = useState<string | null>(null);
  const signInDialogAgent = signInAgentId ? effectiveAgents.find(item => item.id === signInAgentId) as LocalAgent | undefined : undefined;
  /** Re-run the failed request (same text and attachments), optionally on another Agent. */
  const resendFailedTurn = useCallback(async (engine?: SuperAgentEngine) => {
    const lastUser = chat ? [...chat.messages].reverse().find(message => message.role === 'user') : undefined;
    if (!lastUser?.text.trim()) return false;
    return onSend(lastUser.text, {
      ...(lastUser.segments?.length ? { segments: lastUser.segments } : {}),
      ...(lastUser.contextTags?.length ? { contextTags: lastUser.contextTags } : {}),
      ...(lastUser.hiddenInstructions?.trim() ? { hiddenInstructions: lastUser.hiddenInstructions } : {}),
      ...(lastUser.mode ? { mode: lastUser.mode } : {}),
      overrideAttachments: lastUser.attachments ?? [],
      keepDraftAttachments: true,
      ...(engine ? { engine } : {}),
    });
  }, [chat, onSend]);
  const [queueCollapsed, setQueueCollapsed] = useState(false);
  const [editingQueuedId, setEditingQueuedId] = useState<string | null>(null);
  const pendingApprovals = chat?.approvals ?? [];
  const hasPendingApproval = pendingApprovals.length > 0;
  useImperativeHandle(catalogComposerRef, () => (conversationId, prompt) => {
    if (chat?.id !== conversationId || loading || hasPendingApproval) return;
    focusModeComposer();
    composerRef.current?.appendPrompt(prompt);
  }, [chat?.id, loading, hasPendingApproval, focusModeComposer]);
  const approvalKey = pendingApprovals.map(item => item.id).join(',');
  const busy = chat?.state === 'running' || chat?.state === 'waiting';
  const isRunning = chat?.state === 'running' && !hasPendingApproval;
  const starterStudio = resolvePromptStarterStudio(activeMode?.id, modeOptions.audioType);
  const promptStarters = useMemo(
    () => (starterStudio ? getStudioPromptStarters(starterStudio, locale) : []),
    [starterStudio, locale],
  );
  const randomInspirations = useMemo(
    () => (starterStudio ? getStudioRandomInspirations(starterStudio, locale) : []),
    [starterStudio, locale],
  );
  const [starterPlaceholderIndex, setStarterPlaceholderIndex] = useState(-1);
  const [starterHandDismissed, setStarterHandDismissed] = useState(false);
  const [selectedStarterId, setSelectedStarterId] = useState<string | null>(null);
  const lastRandomPromptRef = useRef<string | null>(null);
  const showPromptStarters = !chat && !isRunning && !sending && !hasPendingApproval && !editingQueuedId && !modeOptions.gameTemplate;
  useEffect(() => {
    setStarterPlaceholderIndex(-1);
    setSelectedStarterId(null);
    lastRandomPromptRef.current = null;
  }, [starterStudio]);
  useEffect(() => {
    if (!active || !showPromptStarters || starterHandDismissed) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setStarterHandDismissed(true);
      return;
    }
    const timer = window.setTimeout(() => setStarterHandDismissed(true), 5200);
    return () => window.clearTimeout(timer);
  }, [active, showPromptStarters, starterHandDismissed]);
  useEffect(() => {
    if (!active || !showPromptStarters || randomInspirations.length <= 1) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const timer = window.setInterval(() => {
      setStarterPlaceholderIndex(prev => (prev + 1) % randomInspirations.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [active, showPromptStarters, randomInspirations.length]);
  const applyStarterPrompt = useCallback((starter: StudioPromptStarter) => {
    if (sending || scaffoldingGame || submittingRef.current) return;
    setStarterHandDismissed(true);
    setSelectedStarterId(starter.id);
    setText(starter.prompt);
    composerRef.current?.setPlainText(starter.prompt);
    composerRef.current?.focus();
  }, [sending, scaffoldingGame]);
  const handlePickRandomStarter = useCallback(() => {
    if (sending || scaffoldingGame || submittingRef.current) return;
    const picked = pickNextRandomInspiration(randomInspirations, text, lastRandomPromptRef.current);
    if (!picked) return;
    setStarterHandDismissed(true);
    setSelectedStarterId(null);
    lastRandomPromptRef.current = picked;
    setText(picked);
    composerRef.current?.setPlainText(picked);
    composerRef.current?.focus();
  }, [randomInspirations, text, sending, scaffoldingGame]);
  const queuedMessages = chat?.queuedMessages ?? [];

  useEffect(() => {
    setEditingQueuedId(null);
  }, [chat?.id]);

  useEffect(() => {
    if (editingQueuedId && !queuedMessages.some(item => item.id === editingQueuedId)) {
      setEditingQueuedId(null);
    }
  }, [editingQueuedId, queuedMessages]);

  const hasBrowserAnnotation = attachments.some(att => att.kind === 'browser-annotation');
  const hasAttachedGameProject = attachments.some(att => att.kind === 'game-project');
  const gameBrief = activeMode?.id === 'game'
    ? composeBrief({
        prompt: text,
        genre: modeOptions.gameGenre,
        style: modeOptions.gameStyle,
        setting: modeOptions.gameSetting,
        multiplayer: false,
      })
    : '';
  // Picking a template or new parameters after a one-click copy starts a fresh remix, so it is sendable without text.
  const copyReplacedByOptions = Boolean(
    latestRemixedGame
    && attachments.some(att => att.kind === 'game-project' && att.id === latestRemixedGame.id)
    && (modeOptions.gameTemplate || gameOptionsDifferFrom(modeOptions, latestRemixedGame)),
  );
  const hasGameStudioBrief = activeMode?.id === 'game' && (!hasAttachedGameProject || copyReplacedByOptions) && Boolean(modeOptions.gameTemplate || gameBrief);
  const hasInlineMentions = inlineMentions.length > 0;
  // Local machine only: a Bridge or hosted runtime is not fixed by going back to the launching app.
  // The copied prompt asks for a game, so other creation modes keep the plain setup notice.
  const showHostHandoff = Boolean(hostAppLabel(launchHostAgent))
    && (activeMode ? activeMode.id === 'game' : !chat?.messages.length || chat.intent === 'game')
    && localDirectAvailable && (!activeRuntime || activeRuntime.kind === 'local-direct');
  const hasDraft = Boolean(text.trim()) || hasInlineMentions || hasBrowserAnnotation || hasGameStudioBrief;
  const canSubmit = hasDraft && !sending && !scaffoldingGame && !hasPendingApproval && !loading && (Boolean(editingQueuedId) || runnableEngines.length > 0);

  // Coding turns run without OpenMotion media tools on every engine, so the media hint does not apply.
  const codingConversation = activeMode?.id === 'coding' || chat?.intent === 'coding';

  const engineChoices = useMemo(() => {
    if (activeRuntime?.kind === 'remote-service') {
      return effectiveAgents.map(agent => ({
        id: agent.id as SuperAgentEngine,
        label: agent.label,
        agent: agent as LocalAgent | undefined,
        ready: Boolean(runtimeOnline && agent.installed && agent.auth !== 'signed-out'),
      }));
    }
    const installed = effectiveAgents.filter(item => item.installed || item.id === selection.engine);
    const list = installed.length > 0
      ? installed
      : effectiveAgents.filter(item => item.id === 'codex' || item.id === 'claude');
    if (list.length === 0) {
      return [
        { id: 'codex', label: 'Codex', agent: undefined as LocalAgent | undefined, ready: false },
        { id: 'claude', label: 'Claude Code', agent: undefined as LocalAgent | undefined, ready: false },
      ];
    }
    return list.map(agent => ({
      id: agent.id as SuperAgentEngine,
      label: agent.label,
      agent: agent as LocalAgent | undefined,
      ready: Boolean(runtimeOnline && agent.installed && agent.auth !== 'signed-out'),
    }));
  }, [activeRuntime?.kind, effectiveAgents, runtimeOnline, selection.engine]);

  const browsingChoice = engineChoices.find(item => item.id === browsingEngine) ?? engineChoices[0];

  // Proactively prewarm installed un-inspected local agents (e.g. Antigravity, Codex, Claude)
  // in the background when Super Agent becomes active so switching agents in the picker is instant.
  useEffect(() => {
    if (!active) return;
    if (activeRuntime?.kind === 'remote-service') return;
    if (activeRuntime?.kind === 'local-bridge' && activeRuntime.status !== 'online') return;
    const runtimeKey = activeRuntime?.id ?? 'local';
    const candidates = engineChoices
      .map(item => item.agent)
      .filter((agent): agent is LocalAgent => Boolean(
        agent
        && agent.installed
        && !agent.checkedAt
        && agent.models.length === 0
        && !inspectedEnginesRef.current.has(`${runtimeKey}:${agent.id}`),
      ))
      .slice(0, 4);
    if (!candidates.length) return;
    let cancelled = false;
    for (const target of candidates) {
      inspectedEnginesRef.current.add(`${runtimeKey}:${target.id}`);
      const req = activeRuntime?.kind === 'local-bridge'
        ? inspectBridgeAgent(activeRuntime.id, target.id).then(() => { if (!cancelled) notifyRuntimesChanged(); })
        : gatewayRequest(`settings/agents/${target.id}/inspect`, 'POST', {}).then(() => { if (!cancelled) notifyAgentsChanged(); });
      void req.catch(() => { /* keep fallback default option */ });
    }
    return () => {
      cancelled = true;
    };
  }, [active, activeRuntime?.id, activeRuntime?.kind, activeRuntime?.status, engineChoices]);

  useEffect(() => {
    if (!modelMenuOpen && !headerModelMenuOpen) return;
    if (activeRuntime?.kind === 'remote-service') return;
    if (activeRuntime?.kind === 'local-bridge' && activeRuntime.status !== 'online') return;
    const target = browsingChoice?.agent;
    const inspectKey = `${activeRuntime?.id ?? 'local'}:${browsingChoice?.id ?? ''}`;
    if (!target?.installed || target.checkedAt || target.models.length > 0 || inspectedEnginesRef.current.has(inspectKey)) {
      return;
    }
    inspectedEnginesRef.current.add(inspectKey);
    setInspectingEngine(browsingChoice.id);
    let cancelled = false;
    const req = activeRuntime?.kind === 'local-bridge'
      ? inspectBridgeAgent(activeRuntime.id, target.id).then(() => { if (!cancelled) notifyRuntimesChanged(); })
      : gatewayRequest(`settings/agents/${target.id}/inspect`, 'POST', {}).then(() => { if (!cancelled) notifyAgentsChanged(); });
    void req
      .catch(() => { /* keep fallback default option */ })
      .finally(() => {
        if (!cancelled) setInspectingEngine(current => (current === browsingChoice.id ? null : current));
      });
    return () => {
      cancelled = true;
    };
  }, [modelMenuOpen, headerModelMenuOpen, activeRuntime?.id, activeRuntime?.kind, activeRuntime?.status, browsingChoice?.id, browsingChoice?.agent]);

  useEffect(() => {
    if (!active) return;
    if (homeVisit !== previousHomeVisit.current) {
      // A new visit resets in-component mode and template state to match the route.
      setModeOptions(prev => (prev.gameTemplate ? { ...prev, gameTemplate: null } : prev));
      enterMode(requestedMode, requestedDesignModule);
    } else if (requestedMode && !chat?.messages.length) {
      enterMode(requestedMode, requestedDesignModule);
    } else if (!requestedMode && previousRequestedMode.current && !chat?.id && !draftSeed?.mode) {
      setActiveModeId(null);
    }
    previousHomeVisit.current = homeVisit;
    previousRequestedMode.current = requestedMode;
  }, [active, homeVisit, requestedMode, requestedDesignModule, chat?.id, chat?.messages.length, draftSeed?.mode, enterMode]);

  useEffect(() => {
    const prevId = prevChatIdRef.current;
    prevChatIdRef.current = chat?.id;
    setRenaming(false);
    setMentionMenuOpen(false);
    setEditingQueuedId(null);
    if (prevId && prevId !== chat?.id && !seededThisCommitRef.current) {
      setText('');
      setSegments([]);
      setInlineMentions([]);
      prevInlineKeysRef.current = new Set();
      composerRef.current?.clear();
    }
    if (requestedMode && !chat?.messages.length) {
      enterMode(requestedMode, requestedDesignModule);
    } else if (
      (Boolean(prevId) || Boolean(chat?.messages.length))
      && (!draftSeed || appliedDraftSeedRef.current !== draftSeed.id || !draftSeed.mode)
    ) {
      setActiveModeId(null);
      pendingHiddenInstructionsRef.current = undefined;
      pendingContextTagsRef.current = undefined;
      setModeOptions(prev => (prev.gameTemplate ? { ...prev, gameTemplate: null } : prev));
    }
    followRef.current = true;
  }, [chat?.id]);
  useEffect(() => { seededThisCommitRef.current = false; });

  // The remix panel's "make it mine" just made a copy: it replaces a template staged by 做同款, so the next
  // send edits that copy (with its theme and numbers) instead of starting another remix from the template.
  const clearedForCopyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!latestRemixedGame || clearedForCopyRef.current === latestRemixedGame.id) return;
    clearedForCopyRef.current = latestRemixedGame.id;
    if (!modeOptionsRef.current.gameTemplate) return;
    setModeOptions(prev => (prev.gameTemplate ? { ...prev, gameTemplate: null } : prev));
    // Its prefilled "make a game based on …" goes too, unless the player has written their own words.
    setGameExampleDraft('');
    dismissRemixGlow();
  }, [dismissRemixGlow, latestRemixedGame, setGameExampleDraft]);

  const appliedGameTemplateSeedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!gameTemplateSeed || appliedGameTemplateSeedRef.current === gameTemplateSeed.id) return;
    appliedGameTemplateSeedRef.current = gameTemplateSeed.id;
    const picked = gameTemplateSeed.game;
    if (picked.multiplayer) return;
    setActiveModeId('game');
    updateModeOptions({ gameTemplate: picked });
    setGameExampleDraft(getGameRemixPrompt(picked));
    triggerRemixAttention();
    requestAnimationFrame(focusModeComposer);
  }, [gameTemplateSeed, focusModeComposer, getGameRemixPrompt, setGameExampleDraft, triggerRemixAttention, updateModeOptions]);

  const handleComposerSnapshotChange = useCallback(
    (snap: ComposerSnapshot) => {
      if (snap.text !== gameExampleDraftRef.current || snap.mentions.length > 0) {
        gameExampleDraftRef.current = null;
      }
      setText(snap.text);
      setSegments(snap.segments);
      setInlineMentions(snap.mentions);

      const nextKeys = new Set(snap.mentions.map(resourceKey));
      const removed = new Set<string>();
      for (const k of prevInlineKeysRef.current) {
        if (!nextKeys.has(k)) removed.add(k);
      }
      prevInlineKeysRef.current = nextKeys;

      const currentAtts = attachmentsRef.current;
      const existingKeys = new Set(currentAtts.map(resourceKey));
      const added = snap.mentions.filter(item => !existingKeys.has(resourceKey(item)));
      if (removed.size > 0 || added.length > 0) {
        const filtered = currentAtts.filter(item => !removed.has(resourceKey(item)));
        onAttachmentsChange([...filtered, ...added].slice(0, 30));
      }
    },
    [onAttachmentsChange],
  );

  const handleComposerTriggerChange = useCallback((trig: ComposerMentionTrigger) => {
    if (trig?.active) {
      setMentionQuery(trig.query);
      setMentionMenuSource(trig.kind);
      setMentionMenuOpen(prev => {
        if (!prev) setMentionCategory('all');
        return true;
      });
    } else if (
      mentionMenuOpenRef.current
      && (mentionMenuSourceRef.current === 'at' || mentionMenuSourceRef.current === 'slash')
    ) {
      setMentionMenuOpen(false);
    }
  }, []);

  const handleSelectMentionItem = useCallback(
    (item: SuperAgentResourceAttachment) => {
      const replaceTrigger = mentionMenuSourceRef.current === 'at';
      composerRef.current?.insertMention(item, { replaceTrigger });
      const key = resourceKey(item);
      if (!attachmentsRef.current.some(existing => resourceKey(existing) === key)) {
        onAttachmentsChange([...attachmentsRef.current, item].slice(0, 30));
      }
      if (item.kind === 'motion-template') {
        if (activeModeId === 'motion') updateModeOptions({ motionEngine: 'motion' });
        else if (activeModeId === 'media') updateModeOptions({ mediaSubMode: 'motion' });
      }
      setMentionMenuOpen(false);
      setMentionQuery('');
      requestAnimationFrame(() => composerRef.current?.focus());
    },
    [onAttachmentsChange, activeModeId, updateModeOptions],
  );

  const handleMenuKey = useCallback((action: 'up' | 'down' | 'confirm' | 'escape') => {
    if (action === 'up') mentionMenuRef.current?.move(-1);
    else if (action === 'down') mentionMenuRef.current?.move(1);
    else if (action === 'confirm') mentionMenuRef.current?.confirm();
    else if (action === 'escape') {
      setMentionMenuOpen(false);
      composerRef.current?.focus();
    }
  }, []);

  const toggleResourceAttachment = (item: SuperAgentResourceAttachment) => {
    const key = resourceKey(item);
    const exists = attachments.some(existing => resourceKey(existing) === key);
    if (exists) {
      onAttachmentsChange(attachments.filter(existing => resourceKey(existing) !== key));
      return false;
    }
    if (attachments.length >= 30) return false;
    onAttachmentsChange([...attachments, item]);
    if (item.kind === 'motion-template') {
      if (activeModeId === 'motion') updateModeOptions({ motionEngine: 'motion' });
      else if (activeModeId === 'media') updateModeOptions({ mediaSubMode: 'motion' });
    }
    return true;
  };

  const scrollTimelineToBottom = useCallback(() => {
    if (followRef.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, []);

  const scrollApprovalToBottom = useCallback(() => {
    followRef.current = true;
    window.requestAnimationFrame(() => {
      if (listRef.current) {
        listRef.current.scrollTop = listRef.current.scrollHeight;
      }
    });
  }, []);

  useEffect(() => {
    if (chat?.id || loading || pendingSubmission || hasPendingApproval) {
      void LazyExecutionTimeline.preload().catch(() => {});
    }
  }, [chat?.id, loading, pendingSubmission, hasPendingApproval]);

  useEffect(() => {
    const hasTimeline = Boolean(chat?.messages.length || chat?.approvals.length);
    if (hasTimeline) scrollTimelineToBottom();
  }, [chat?.updatedAt, chat?.messages.length, chat?.approvals.length, scrollTimelineToBottom]);

  useEffect(() => {
    if (!approvalKey) return;
    followRef.current = true;
    const raf = window.requestAnimationFrame(() => {
      if (listRef.current) {
        listRef.current.scrollTop = listRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [approvalKey]);

  useEffect(() => {
    if (!chat?.messages.length && listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [activeModeId, chat?.id, chat?.messages.length]);

  const focusComposerAfterModeChange = useCallback(() => {
    requestAnimationFrame(() => composerRef.current?.focus());
  }, []);

  const exitActiveMode = useCallback(() => {
    sampleAttachSeqRef.current += 1;
    autoSampleKeyRef.current = null;
    pendingSampleUploadRef.current = null;
    setActiveModeId(null);
    updateModeOptions({ gameTemplate: null });
    if (requestedMode) onChangeRequestedMode?.(null);
    focusComposerAfterModeChange();
  }, [requestedMode, onChangeRequestedMode, updateModeOptions, focusComposerAfterModeChange]);

  const applyPickedPromptMeta = useCallback((meta?: PickPromptMeta) => {
    const seq = ++sampleAttachSeqRef.current;
    if (meta?.optionsPatch) {
      updateModeOptions(meta.optionsPatch);
    }
    if (meta?.clearGameAttachments && attachmentsRef.current.some(att => att.kind === 'game-project')) {
      const next = attachmentsRef.current.filter(att => att.kind !== 'game-project');
      attachmentsRef.current = next;
      onAttachmentsChange(next);
    }
    const prevAutoKey = autoSampleKeyRef.current;
    const ref = meta?.referenceImage ?? null;
    if (!ref) {
      pendingSampleUploadRef.current = null;
      if (prevAutoKey && attachmentsRef.current.some(att => resourceKey(att) === prevAutoKey)) {
        const next = attachmentsRef.current.filter(att => resourceKey(att) !== prevAutoKey);
        attachmentsRef.current = next;
        onAttachmentsChange(next);
      }
      autoSampleKeyRef.current = null;
      return;
    }

    const inferSampleMime = (filename: string) => {
      const lower = filename.toLowerCase();
      if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
      if (lower.endsWith('.webp')) return 'image/webp';
      return 'image/png';
    };

    const attachUploaded = (uploaded: SuperAgentResourceAttachment) => {
      if (seq !== sampleAttachSeqRef.current) return;
      const nextKey = resourceKey(uploaded);
      const base = prevAutoKey && prevAutoKey !== nextKey
        ? attachmentsRef.current.filter(att => resourceKey(att) !== prevAutoKey)
        : [...attachmentsRef.current];
      if (!base.some(att => resourceKey(att) === nextKey)) {
        base.push(uploaded);
      }
      const capped = base.slice(0, 30);
      autoSampleKeyRef.current = nextKey;
      attachmentsRef.current = capped;
      onAttachmentsChange(capped);
    };

    const cached = sampleReferenceCacheRef.current.get(ref.url);
    if (cached) {
      pendingSampleUploadRef.current = null;
      attachUploaded(cached);
      return;
    }

    const uploadTask = (async () => {
      try {
        let res = await fetch(ref.url).catch(() => null);
        if ((!res || !res.ok) && ref.fallbackUrl) {
          res = await fetch(ref.fallbackUrl).catch(() => null);
        }
        if (!res || !res.ok) {
          throw new Error(`HTTP ${res?.status ?? 0}`);
        }
        const blob = await res.blob();
        if (!blob.size) throw new Error('Reference sample image was empty');
        const mime = blob.type && blob.type !== 'application/octet-stream' ? blob.type : inferSampleMime(ref.filename);
        const file = new File([blob], ref.filename, { type: mime });
        const uploaded = await uploadSuperAgentFile(file);
        const titled: SuperAgentResourceAttachment = ref.title
          ? { ...uploaded, title: uploaded.title || ref.title }
          : uploaded;
        sampleReferenceCacheRef.current.set(ref.url, titled);
        if (seq !== sampleAttachSeqRef.current) return;
        attachUploaded(titled);
        if (titled.kind === 'asset') onResourcesUploaded?.();
      } catch (error) {
        if (seq !== sampleAttachSeqRef.current) return;
        onError(error instanceof Error ? error.message : t('Could not attach reference sample'));
      } finally {
        if (seq === sampleAttachSeqRef.current) {
          pendingSampleUploadRef.current = null;
        }
      }
    })();
    pendingSampleUploadRef.current = uploadTask;
  }, [onAttachmentsChange, onError, onResourcesUploaded, t, updateModeOptions]);

  const switchActiveMode = (value: string) => {
    const mode = findSuperAgentMode(value);
    if (!mode) return;
    setActiveModeId(mode.id);
    onChangeRequestedMode?.(mode.id);
    focusComposerAfterModeChange();
  };

  const handleStartEditQueued = (item: SuperAgentQueuedMessage) => {
    setEditingQueuedId(item.id);
    setText(item.text);
    setSegments(item.segments ?? []);
    const itemAtts = item.attachments ? [...item.attachments] : [];
    onAttachmentsChange(itemAtts);
    const mentionKeys = new Set(
      (item.segments ?? []).filter(seg => seg.type === 'mention').map(seg => seg.attachmentKey),
    );
    const matchedInline = itemAtts.filter(att => mentionKeys.has(resourceKey(att)));
    setInlineMentions(matchedInline);
    prevInlineKeysRef.current = new Set(matchedInline.map(resourceKey));
    composerRef.current?.setStructuredContent(item.text, item.segments, itemAtts);
    pendingHiddenInstructionsRef.current = item.hiddenInstructions;
    pendingContextTagsRef.current = item.contextTags;
    if (item.mode && findSuperAgentMode(item.mode)) {
      setActiveModeId(item.mode);
      if (item.workingDir) {
        updateModeOptions({ codingWorkdir: item.workingDir });
      }
    } else {
      setActiveModeId(null);
    }
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  const handleCancelEditQueued = () => {
    setEditingQueuedId(null);
    setText('');
    setSegments([]);
    setInlineMentions([]);
    prevInlineKeysRef.current = new Set();
    composerRef.current?.clear();
    onAttachmentsChange([]);
    pendingHiddenInstructionsRef.current = undefined;
    pendingContextTagsRef.current = undefined;
    setActiveModeId(null);
  };

  const clearComposerAfterSubmit = (options?: { clearAttachments?: boolean; resetMode?: boolean }) => {
    setText('');
    setSegments([]);
    setInlineMentions([]);
    prevInlineKeysRef.current = new Set();
    composerRef.current?.clear();
    setMentionMenuOpen(false);
    autoSampleKeyRef.current = null;
    pendingHiddenInstructionsRef.current = undefined;
    pendingContextTagsRef.current = undefined;
    if (options?.clearAttachments) {
      attachmentsRef.current = [];
      onAttachmentsChange([]);
    }
    if (options?.resetMode) {
      setActiveModeId(null);
      updateModeOptions({ gameTemplate: null });
    }
  };

  const restoreComposerDraft = (snapshot: {
    text: string;
    segments: SuperAgentPromptSegment[];
    mentions: SuperAgentResourceAttachment[];
    attachments: SuperAgentResourceAttachment[];
    hiddenInstructions?: string;
    contextTags?: SuperAgentContextTag[];
    modeId: SuperAgentCreationModeId | null;
    gameTemplate: ModeComposerOptions['gameTemplate'];
    editingQueuedId?: string | null;
  }) => {
    const currentSnap = composerRef.current?.getSnapshot();
    if (currentSnap && (currentSnap.text.trim() || currentSnap.mentions.length > 0)) {
      return;
    }
    if (snapshot.editingQueuedId !== undefined) {
      setEditingQueuedId(snapshot.editingQueuedId);
    }
    setText(snapshot.text);
    setSegments(snapshot.segments);
    setInlineMentions(snapshot.mentions);
    prevInlineKeysRef.current = new Set(snapshot.mentions.map(resourceKey));
    composerRef.current?.setStructuredContent(snapshot.text, snapshot.segments, snapshot.attachments);
    attachmentsRef.current = snapshot.attachments;
    onAttachmentsChange(snapshot.attachments);
    pendingHiddenInstructionsRef.current = snapshot.hiddenInstructions;
    pendingContextTagsRef.current = snapshot.contextTags;
    if (snapshot.modeId) {
      setActiveModeId(snapshot.modeId);
    }
    if (snapshot.gameTemplate) {
      updateModeOptions({ gameTemplate: snapshot.gameTemplate });
    }
  };

  const handleSubmit = async (overrideBehavior?: SuperAgentFollowUpMode) => {
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    try {
      if (pendingSampleUploadRef.current) {
        await pendingSampleUploadRef.current;
      }
      const activeModeOptions = modeOptionsRef.current;
      const snap = composerRef.current?.getSnapshot() ?? { text, segments, mentions: inlineMentions };
      const snapText = snap.text || text;
      const snapHasMentions = snap.segments.some(seg => seg.type === 'mention');
      const outgoingSegments = snapHasMentions ? snap.segments : undefined;
      const mergedAttachments: SuperAgentResourceAttachment[] = [...attachmentsRef.current];
      for (const m of snap.mentions) {
        if (!mergedAttachments.some(existing => resourceKey(existing) === resourceKey(m))) {
          mergedAttachments.push(m);
        }
      }
      let cappedAttachments = mergedAttachments.slice(0, 30);
      const draftSnapshot = {
        text: snap.text || text,
        segments: snap.segments,
        mentions: snap.mentions,
        attachments: cappedAttachments,
        hiddenInstructions: pendingHiddenInstructionsRef.current,
        contextTags: pendingContextTagsRef.current,
        modeId: activeModeId,
        gameTemplate: activeModeOptions.gameTemplate ?? null,
      };

      // A one-click remix copy is attached to the composer: the next prompt edits that playable copy in place
      // instead of scaffolding a new game, and the copy stays open in the preview while the Agent works.
      const attachedCopy = !editingQueuedId && activeMode?.id === 'game' && latestRemixedGame && !latestRemixedGame.multiplayer
        && cappedAttachments.some(att => att.kind === 'game-project' && att.id === latestRemixedGame.id)
        ? latestRemixedGame
        : null;
      // A newly picked template, or genre/style/setting/layout changes that only a fresh copy can persist,
      // replace the attached copy: those sends take the parameterized template remix path below, which only
      // runs for a new chat. In a chat that already has messages the copy stays attached: parameter changes
      // are forwarded to the in-place edit, and a newly picked template keeps the ordinary send path.
      const engineReadyForScaffold = canPreScaffoldForEngine({
        runtimeOnline,
        agents: effectiveAgents,
        engine: selection.engine,
      });
      const canScaffoldGame = !editingQueuedId && activeMode?.id === 'game' && !chat?.messages.length;
      const copyParamsDiffer = Boolean(attachedCopy && gameOptionsDifferFrom(activeModeOptions, attachedCopy));
      const copyPlan = planRemixCopySend({
        hasCopy: Boolean(attachedCopy),
        canScaffold: canScaffoldGame,
        templatePicked: Boolean(activeModeOptions.gameTemplate),
        paramsDiffer: copyParamsDiffer,
      });
      const copyNeedsFreshRemix = copyPlan === 'fresh-remix';
      const remixCopy = copyPlan === 'edit-copy' ? attachedCopy : null;
      const copyTemplate: GameCard | null = attachedCopy && copyNeedsFreshRemix && !activeModeOptions.gameTemplate && attachedCopy.remixOf
        ? { ...attachedCopy, id: attachedCopy.remixOf, source: 'template', status: 'published', remixOf: null }
        : null;
      if (attachedCopy && copyNeedsFreshRemix) {
        cappedAttachments = cappedAttachments.filter(att => !(att.kind === 'game-project' && att.id === attachedCopy.id));
      }
      if (remixCopy) {
        let instruction = '';
        try {
          instruction = (await gameApi.handoff(remixCopy.id)).agentInstruction;
          rememberInstruction(remixCopy.id, instruction);
        } catch {
          // Offline handoff lookups fall back to a plain in-place edit; the attachment still names the copy.
        }
        const trimmedInput = snapText.trim();
        const hasCustomInputText = Boolean(trimmedInput) && !matchesDefaultGameDescription(remixCopy, trimmedInput);
        const displayTitle = localizedGameTitle(remixCopy, locale);
        // Parameter changes picked in a chat that already has messages cannot re-copy the template,
        // so they are forwarded to the in-place edit as requested modifications.
        const copyOverrideParts = copyParamsDiffer
          ? [
              activeModeOptions.gameGenre && activeModeOptions.gameGenre !== remixCopy.genre
                ? `Genre: ${genreLabels[activeModeOptions.gameGenre]}`
                : '',
              activeModeOptions.gameStyle && activeModeOptions.gameStyle !== remixCopy.style
                ? `Style: ${styleLabels[activeModeOptions.gameStyle]}`
                : '',
              activeModeOptions.gameSetting && activeModeOptions.gameSetting !== remixCopy.setting
                ? `Setting: ${settingLabels[activeModeOptions.gameSetting]}`
                : '',
              activeModeOptions.gameOrientation && activeModeOptions.gameOrientation !== (remixCopy.orientation ?? 'landscape')
                ? `Layout: ${activeModeOptions.gameOrientation === 'portrait' ? 'Portrait (9:16)' : 'Landscape (16:9)'}`
                : '',
            ].filter(Boolean)
          : [];
        const copyForInstructions: GameCard = copyOverrideParts.length > 0
          ? {
              ...remixCopy,
              genre: activeModeOptions.gameGenre ?? remixCopy.genre,
              style: activeModeOptions.gameStyle ?? remixCopy.style,
              setting: activeModeOptions.gameSetting ?? remixCopy.setting,
              orientation: activeModeOptions.gameOrientation ?? remixCopy.orientation,
            }
          : remixCopy;
        const builtInCopy = Boolean(instruction) && isBuiltInTemplateCopyInstruction(instruction, remixCopy.id);
        const overrideNotes = copyOverrideParts.length > 0 && !builtInCopy
          ? `Requested parameter changes for this copy: ${copyOverrideParts.join(', ')}.`
          : undefined;
        const hiddenInstructions = instruction
          ? buildGameHiddenInstructions(
              copyForInstructions,
              instruction,
              overrideNotes,
              builtInCopy
                ? {
                    builtInTemplateRemix: true,
                    hasUserPromptText: hasCustomInputText,
                    parameterOverrides: copyOverrideParts,
                    hasExtraAttachments: cappedAttachments.length > 1,
                    locale,
                  }
                : undefined,
            )
          : undefined;
        const effectiveFollowUp = isRunning ? (overrideBehavior ?? followUpBehavior) : undefined;
        clearComposerAfterSubmit({ clearAttachments: true, resetMode: true });
        followRef.current = true;
        const ok = await onSend(trimmedInput || buildGameUserPrompt(remixCopy, locale), {
          ...(outgoingSegments ? { segments: outgoingSegments } : {}),
          ...(hiddenInstructions ? { hiddenInstructions } : {}),
          contextTags: buildGameContextTags(copyForInstructions, t),
          mode: 'game',
          overrideAttachments: cappedAttachments,
          ...(effectiveFollowUp ? { followUpBehavior: effectiveFollowUp } : {}),
          initialArtifact: toGameArtifact(remixCopy, displayTitle),
        });
        if (!ok) restoreComposerDraft(draftSnapshot);
        return;
      }

      // Other attached games stay as references when a replaced copy is remixed again from its template.
      const freshRemixOfCopy = Boolean(attachedCopy && copyNeedsFreshRemix);
      const pickedGameTemplate = activeModeOptions.gameTemplate ?? copyTemplate;
      const selectedGameTemplate = pickedGameTemplate && !pickedGameTemplate.multiplayer && !isExternalEmbedRemixBlocked(pickedGameTemplate.id)
        ? pickedGameTemplate
        : null;
      // Only explicit template remixes pre-materialize a workspace game on Turn 1; blank prompts are delegated
      // to the Agent so Q&A and architecture discussions create zero orphan drafts. Built-in local template
      // remixes materialize a playable copy (not an empty starter draft) that must survive sign-in recovery,
      // while external community template remixes remain gated on engine readiness.
      const isLocalTemplateRemix = Boolean(selectedGameTemplate && !selectedGameTemplate.external);
      if (
        canScaffoldGame
        && selectedGameTemplate
        && (engineReadyForScaffold || isLocalTemplateRemix)
        && (freshRemixOfCopy || !cappedAttachments.some(att => att.kind === 'game-project'))
      ) {
        const selectedTemplate = selectedGameTemplate;
        setScaffoldingGame(true);
        let gameScaffoldSent = false;
        let createdGameId: string | null = null;
        let deleteDraftOnSendFailure = false;
        const trackedCreate = {
          source: selectedTemplate,
          brief: {
            genre: activeModeOptions.gameGenre ?? selectedTemplate.genre ?? null,
            style: activeModeOptions.gameStyle ?? selectedTemplate.style ?? null,
            setting: activeModeOptions.gameSetting ?? selectedTemplate.setting ?? null,
            orientation: (
              activeModeOptions.gameOrientation
              ?? (selectedTemplate.external
                ? (isPlayableAd(activeModeOptions) ? 'portrait' : selectedTemplate.orientation ?? 'landscape')
                : effectiveGameOrientation(activeModeOptions) ?? selectedTemplate.orientation ?? 'landscape')
            ) as 'landscape' | 'portrait',
            multiplayer: false,
            playableAd: isPlayableAd(activeModeOptions),
            hasPrompt: Boolean(snapText.trim()),
          },
        };
        const createRoute = 'remix' as const;
        try {
          const localRemixOverrides = !selectedTemplate.external
            ? {
                ...(activeModeOptions.gameGenre ? { genre: activeModeOptions.gameGenre } : {}),
                ...(activeModeOptions.gameStyle ? { style: activeModeOptions.gameStyle } : {}),
                ...(activeModeOptions.gameSetting ? { setting: activeModeOptions.gameSetting } : {}),
                ...(activeModeOptions.gameOrientation ? { orientation: activeModeOptions.gameOrientation } : {}),
              }
            : undefined;
          const created = !selectedTemplate.external
            ? await gameApi.remix(selectedTemplate.id, localRemixOverrides)
            : await gameApi.create({
                prompt: [communityRemixPrompt(selectedTemplate), snapText.trim()].filter(Boolean).join('\n\n'),
                genre: activeModeOptions.gameGenre ?? selectedTemplate.genre,
                style: activeModeOptions.gameStyle ?? selectedTemplate.style,
                setting: activeModeOptions.gameSetting ?? selectedTemplate.setting,
                multiplayer: false,
                orientation: effectiveGameOrientation(activeModeOptions) ?? selectedTemplate.orientation ?? 'landscape',
                playableAd: isPlayableAd(activeModeOptions),
              });
          createdGameId = created.game.id;
          rememberInstruction(created.game.id, created.agentInstruction);
          const displayTitle = localizedGameTitle(created.game, locale);
          const ready = created.game.status === 'ready' || created.game.status === 'published';
          const userVisiblePrompt = snapText.trim()
            || (selectedTemplate
              ? t('Remix · {title}', { title: localizedGameTitle(selectedTemplate, locale) })
              : buildGameUserPrompt(created.game, locale));
          const remixOverrideParts = selectedTemplate && !selectedTemplate.external
            ? [
                activeModeOptions.gameGenre && activeModeOptions.gameGenre !== selectedTemplate.genre
                  ? `Genre: ${genreLabels[activeModeOptions.gameGenre]}`
                  : '',
                activeModeOptions.gameStyle && activeModeOptions.gameStyle !== selectedTemplate.style
                  ? `Style: ${styleLabels[activeModeOptions.gameStyle]}`
                  : '',
                activeModeOptions.gameSetting && activeModeOptions.gameSetting !== selectedTemplate.setting
                  ? `Setting: ${settingLabels[activeModeOptions.gameSetting]}`
                  : '',
                activeModeOptions.gameOrientation && activeModeOptions.gameOrientation !== (selectedTemplate.orientation ?? 'landscape')
                  ? `Layout: ${activeModeOptions.gameOrientation === 'portrait' ? 'Portrait (9:16)' : 'Landscape (16:9)'}`
                  : '',
              ].filter(Boolean)
            : [];
          const isBuiltInTemplateRemix = Boolean(
            selectedTemplate && isReadyBuiltInTemplate(selectedTemplate),
          );
          const trimmedInput = snapText.trim();
          const hasCustomInputText = Boolean(trimmedInput)
            && !(selectedTemplate && (trimmedInput === getGameRemixPrompt(selectedTemplate)
              || matchesDefaultGameDescription(selectedTemplate, trimmedInput)));
          const remixUserNotes = [
            remixOverrideParts.length > 0 ? `Requested remix overrides: ${remixOverrideParts.join(', ')}.` : '',
            hasCustomInputText ? trimmedInput : '',
          ].filter(Boolean).join('\n');
          const effectiveGameForInstructions = selectedTemplate && !selectedTemplate.external
            ? {
                ...created.game,
                genre: activeModeOptions.gameGenre ?? created.game.genre,
                style: activeModeOptions.gameStyle ?? created.game.style,
                setting: activeModeOptions.gameSetting ?? created.game.setting,
                orientation: activeModeOptions.gameOrientation ?? created.game.orientation,
                playableAd: (activeModeOptions.gameOrientation ?? created.game.orientation) === 'landscape'
                  ? false
                  : created.game.playableAd,
              }
            : created.game;
          const hiddenInstructions = buildGameHiddenInstructions(
            effectiveGameForInstructions,
            created.agentInstruction,
            selectedTemplate && remixUserNotes ? remixUserNotes : undefined,
            isBuiltInTemplateRemix
              ? {
                  builtInTemplateRemix: true,
                  hasUserPromptText: hasCustomInputText,
                  parameterOverrides: remixOverrideParts,
                  hasExtraAttachments: cappedAttachments.length > 0,
                  locale,
                }
              : { monetizableMiniGame: !isLocalTemplateRemix && activeModeOptions.gamePlayableAd && effectiveGameForInstructions.orientation === 'landscape' },
          );
          const contextTags: SuperAgentContextTag[] = [
            ...buildGameContextTags(
              { ...effectiveGameForInstructions, playableAd: isPlayableAd(activeModeOptions) || Boolean(effectiveGameForInstructions.playableAd) },
              t,
            ),
            ...(selectedTemplate
              ? [{ kind: 'param' as const, label: `${t('Remix', undefined, 'game')} · ${localizedGameTitle(selectedTemplate, locale)}` }]
              : []),
          ];
          const nextAttachments = [...cappedAttachments, toGameResourceAttachment(effectiveGameForInstructions, displayTitle)];
          deleteDraftOnSendFailure = !ready && !isBuiltInTemplateRemix;
          clearComposerAfterSubmit({ clearAttachments: true, resetMode: true });
          followRef.current = true;
          gameScaffoldSent = true;
          const ok = await onSend(userVisiblePrompt, {
            ...(outgoingSegments ? { segments: outgoingSegments } : {}),
            hiddenInstructions,
            contextTags,
            mode: 'game',
            overrideAttachments: nextAttachments,
            // A built-in template copy is playable before the Agent starts editing it, so open it right away.
            ...(ready || isBuiltInTemplateRemix ? { initialArtifact: toGameArtifact(effectiveGameForInstructions, displayTitle) } : {}),
          });
          if (ok) {
            reportGameCreate(createRoute, { game: created.game, handoff: 'super_agent' }, trackedCreate);
          } else {
            restoreComposerDraft(draftSnapshot);
            if (deleteDraftOnSendFailure) void gameApi.delete(created.game.id).catch(() => {});
          }
          return;
        } catch (error) {
          if (gameScaffoldSent) {
            restoreComposerDraft(draftSnapshot);
            if (createdGameId && deleteDraftOnSendFailure) void gameApi.delete(createdGameId).catch(() => {});
            return;
          }
          reportGameCreate(createRoute, { error: error instanceof TypeError ? 'service_unavailable' : 'rejected' }, trackedCreate);
          // Fall back to prompt prefix when offline or local game service is unavailable.
        } finally {
          setScaffoldingGame(false);
        }
      }

      const attachedImageReferences = cappedAttachments
        .filter((att): att is SuperAgentResourceAttachment & { versionId: string } =>
          att.kind === 'asset' && att.modality === 'image' && Boolean(att.versionId))
        .map(att => ({ assetId: att.id, versionId: att.versionId }));
      const hasInputImage = attachedImageReferences.length > 0
        || cappedAttachments.some(att => att.kind === 'asset' && att.modality === 'image');
      const mediaExtra: MediaPromptExtra = {
        routes: mediaRoutesRef.current,
        providers: mediaProvidersRef.current,
        hasInputImage,
        attachedImageReferences,
      };
      // The default-on playable ad only shapes a brand-new game; edits keep the attached game's format.
      const startsNewGame = activeMode?.id === 'game' && !chat?.messages.length && !cappedAttachments.some(att => att.kind === 'game-project');
      const promptModeOptions = startsNewGame ? activeModeOptions : withoutImplicitPlayableAd(activeModeOptions);
      const prefix = activeMode
        ? formatModePromptPrefix(activeMode, promptModeOptions, mediaModelsRef.current, mediaExtra)
        : '';
      const modeDirective = activeMode
        ? buildModeHiddenDirective(activeMode, promptModeOptions, mediaModelsRef.current, mediaExtra)
        : undefined;
      const annotationSummary = cappedAttachments
        .filter(att => att.kind === 'browser-annotation')
        .map(att => att.annotation?.comment?.trim() || '')
        .filter(Boolean)
        .join('\n')
        || (hasBrowserAnnotation ? t('Update the page based on the attached browser preview annotations.') : '');
      const rawBody = snapText.trim() || annotationSummary || (activeMode?.id === 'game' ? gameBrief : '') || prefix;
      let outgoingAttachments = cappedAttachments;
      let scaffoldNote = '';
      let initialArtifact: Partial<SuperAgentArtifact> | undefined;

      const deriveDraftTitle = (fallback: string) => {
        const line = snapText.trim().split(/\r?\n/, 1)[0]?.replace(/\s+/g, ' ').trim() || '';
        if (!line) return fallback;
        return line.length > 48 ? `${line.slice(0, 47).trim()}…` : line;
      };

      const scaffoldDesignScenario =
        activeMode?.id === 'design' && activeModeOptions.designFormat === 'html'
          ? activeModeOptions.designScenario
          : activeMode?.id === 'research'
            ? researchDesignScenario(activeModeOptions.researchFormat)
            : activeMode?.id === 'visualization'
              ? visualizationDesignScenario(activeModeOptions.vizType)
              : null;

      // Only pre-scaffold Design/Motion projects on Turn 1 when the user explicitly picked a template;
      // blank prompts are delegated to the Agent so Q&A/discussion turns create zero orphan projects.
      const selectedDesignTemplate = cappedAttachments.find(att => att.kind === 'design-template');
      const selectedMotionTemplate = cappedAttachments.find(att => att.kind === 'motion-template');

      if (
        !editingQueuedId
        && !chat?.messages.length
        && engineReadyForScaffold
        && scaffoldDesignScenario
        && selectedDesignTemplate
        && !cappedAttachments.some(att => att.kind === 'design-project')
      ) {
        try {
          const scenarioLabel = findDesignScenario(scaffoldDesignScenario)?.label || 'Design project';
          const { project } = await designClient.createProject({
            scenario: scaffoldDesignScenario,
            title: deriveDraftTitle(t(scenarioLabel)),
            templateId: selectedDesignTemplate.id,
          });
          if (project?.id) {
            initialArtifact = {
              id: `design:${project.id}`,
              kind: 'design-project',
              title: project.title,
              subtitle: project.scenario,
              projectId: project.id,
              scenario: project.scenario,
              entry: project.entry,
              revision: project.revision,
              url: `${designRoutes.raw(project.id, project.entry)}?rev=${encodeURIComponent(project.revision || '')}`,
            };
            outgoingAttachments = [
              ...cappedAttachments,
              {
                id: project.id,
                kind: 'design-project' as const,
                title: project.title,
                subtitle: project.scenario,
                scenario: project.scenario,
              },
            ].slice(0, 30);
            scaffoldNote = `An editable Design Studio project is already created and open in the right-hand editor: projectId="${project.id}" (scenario="${project.scenario}", entry="${project.entry}", revision="${project.revision}"). Edit this existing project directly with opendesign_file_write(action="write", studio="design", projectId="${project.id}") instead of creating a duplicate project.`;
          }
        } catch {
          // Fall back cleanly to Agent tool creation when offline or mocked.
        }
      } else if (
        !editingQueuedId
        && !chat?.messages.length
        && engineReadyForScaffold
        && ((activeMode?.id === 'motion' && activeModeOptions.motionEngine !== 'video-model')
          || (activeMode?.id === 'media' && activeModeOptions.mediaSubMode === 'motion'))
        && selectedMotionTemplate
        && !cappedAttachments.some(att => att.kind === 'motion-project')
      ) {
        try {
          const statusRes = await fetch('/motion-api/project/status');
          if (statusRes.ok) {
            const status = (await statusRes.json()) as { revision?: string; projectId?: string };
            if (typeof status?.revision === 'string' && /^[a-f0-9]{64}$/.test(status.revision)) {
              const createRes = await fetch('/motion-api/projects', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  expectedRevision: status.revision,
                  ...(status.projectId ? { expectedProjectId: status.projectId } : {}),
                  title: deriveDraftTitle(t('Motion Video')),
                  instruction: snapText.trim() || prefix,
                  templateId: selectedMotionTemplate.id,
                }),
              });
              if (createRes.ok) {
                const created = (await createRes.json()) as {
                  projectId?: string;
                  projectTitle?: string;
                  sessionId?: string;
                  revision?: string;
                };
                if (created?.projectId) {
                  const title = created.projectTitle || deriveDraftTitle(t('Motion Video'));
                  initialArtifact = {
                    id: `motion:${created.projectId}`,
                    kind: 'motion-project',
                    title,
                    subtitle: 'Motion Studio',
                    projectId: created.projectId,
                    ...(created.sessionId ? { sessionId: created.sessionId } : {}),
                    ...(created.revision ? { revision: created.revision } : {}),
                  };
                  outgoingAttachments = [
                    ...cappedAttachments,
                    {
                      id: created.projectId,
                      kind: 'motion-project' as const,
                      title,
                      subtitle: 'Motion Studio',
                    },
                  ].slice(0, 30);
                  scaffoldNote = `An editable Motion Studio project is already created and open in the right-hand editor: projectId="${created.projectId}". Edit this existing project directly with opendesign_file_write(action="write", studio="motion", projectId="${created.projectId}") instead of creating a duplicate project.`;
                }
              }
            }
          }
        } catch {
          // Fall back cleanly to Agent tool creation when offline, uninitialized, or mocked.
        }
      }

      const hiddenInstructions = [
        scaffoldNote,
        rawBody === prefix ? '' : prefix,
        modeDirective,
        pendingHiddenInstructionsRef.current,
      ].filter(Boolean).join('\n\n') || undefined;
      const contextTags = activeMode
        ? buildModeContextTags(activeMode, promptModeOptions, mediaModelsRef.current, t, locale, mediaExtra)
        : pendingContextTagsRef.current;
      if (editingQueuedId && onUpdateQueued) {
        const targetQueuedId = editingQueuedId;
        const patch = {
          text: rawBody,
          ...(outgoingSegments ? { segments: outgoingSegments } : { segments: [] }),
          attachments: outgoingAttachments,
          contextTags: contextTags ?? [],
          hiddenInstructions: hiddenInstructions ?? '',
          mode: activeMode?.id ?? null,
          ...(activeMode?.id === 'coding' ? { workingDir: activeModeOptions.codingWorkdir.trim() } : {}),
        };
        setEditingQueuedId(null);
        clearComposerAfterSubmit({ clearAttachments: true, resetMode: true });
        const ok = await onUpdateQueued(targetQueuedId, patch);
        if (!ok) {
          restoreComposerDraft({ ...draftSnapshot, editingQueuedId: targetQueuedId });
        }
        return;
      }

      const effectiveFollowUp = isRunning ? (overrideBehavior ?? followUpBehavior) : undefined;
      const isImmediateTurn = effectiveFollowUp !== 'queue';
      if (isImmediateTurn) {
        setPendingSubmission({
          id: `optimistic-${Date.now()}`,
          text: rawBody,
          ...(outgoingSegments ? { segments: outgoingSegments } : {}),
          attachments: outgoingAttachments,
          contextTags,
          startedAt: Date.now(),
        });
        followRef.current = true;
      }
      clearComposerAfterSubmit({ clearAttachments: true, resetMode: true });
      try {
        const ok = await onSend(rawBody, {
          ...(outgoingSegments ? { segments: outgoingSegments } : {}),
          overrideAttachments: outgoingAttachments,
          ...(hiddenInstructions ? { hiddenInstructions } : {}),
          ...(contextTags?.length ? { contextTags } : {}),
          ...(activeMode ? { mode: activeMode.id } : {}),
          ...(activeMode?.id === 'coding' && activeModeOptions.codingWorkdir.trim()
            ? { workingDir: activeModeOptions.codingWorkdir.trim() }
            : {}),
          ...(initialArtifact ? { initialArtifact } : {}),
          ...(effectiveFollowUp ? { followUpBehavior: effectiveFollowUp } : {}),
        });
        if (!ok) {
          restoreComposerDraft(draftSnapshot);
        }
      } finally {
        if (isImmediateTurn) {
          setPendingSubmission(null);
        }
      }
    } finally {
      submittingRef.current = false;
    }
  };

  const handleSubmitRef = useRef<() => Promise<void>>(async () => {});
  handleSubmitRef.current = () => handleSubmit();
  useEffect(() => {
    if (!autoSendPromptTick) return;
    setAutoSendPromptTick(0);
    if (!canSubmit || submittingRef.current) return;
    void handleSubmitRef.current();
  }, [autoSendPromptTick, canSubmit]);

  const handleFilesUpload = async (input: File[] | FileList | null) => {
    const fileList = input ? Array.from(input).slice(0, 30) : [];
    if (!fileList.length || uploading) return;
    setUploading(true);
    try {
      const added: SuperAgentResourceAttachment[] = [];
      let uploadedMedia = false;
      for (const file of fileList) {
        const attachment = await uploadSuperAgentFile(file);
        if (attachment.kind === 'asset') uploadedMedia = true;
        added.push(attachment);
        composerRef.current?.insertMention(attachment, { replaceTrigger: false });
      }
      const next = [...attachmentsRef.current];
      for (const item of added) {
        if (!next.some(existing => resourceKey(existing) === resourceKey(item))) {
          next.push(item);
        }
      }
      onAttachmentsChange(next.slice(0, 30));
      if (uploadedMedia) onResourcesUploaded?.();
      setMentionMenuOpen(false);
      requestAnimationFrame(() => composerRef.current?.focus());
    } catch (error) {
      onError(error instanceof Error ? error.message : t('Could not upload file'));
    } finally {
      setUploading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = '';
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  const isExternalHandoffReady = Boolean(chat && !chat.messages.length && !pendingSubmission && chat.externalHandoff && !loading && !loadFailed);
  const hasModeLanding = Boolean(
    activeMode
    && !chat?.messages.length
    && !pendingSubmission
    && !loading
    && !loadFailed
    && !isExternalMirrorView
    && !isExternalHandoffReady,
  );
  const hasGameLanding = activeMode?.id === 'game' && hasModeLanding;
  const hasStudioLandingWithoutHeader = (activeMode?.id === 'design' || activeMode?.id === 'motion') && hasModeLanding;
  const hideGameLandingHeader = (hasGameLanding && (playingGameId !== null || (sidebarOpen && !chat && !viewerOpen)))
    || (hasStudioLandingWithoutHeader && sidebarOpen && !chat && !viewerOpen && !onBack);
  const changeLandingOptions = (patch: Partial<ModeComposerOptions>) => {
    const hasRemix = Boolean(modeOptionsRef.current.gameTemplate);
    updateModeOptions(patch);
    if (!hasGameLanding) return;
    if (patch.gameTemplate !== undefined) {
      setGameExampleDraft(patch.gameTemplate ? getGameRemixPrompt(patch.gameTemplate) : '');
      if (!patch.gameTemplate) dismissRemixGlow();
    } else if (!hasRemix && patch.gameGenre !== undefined) {
      setGameExampleDraft(patch.gameGenre ? t(genrePlaceholders[patch.gameGenre]) : '');
    }
  };
  const sendAction = (!busy || Boolean(editingQueuedId) || (isRunning && hasDraft)) && (
    <IconButton
      variant="plain"
      className="om-sa-send-btn"
      data-ready={canSubmit || undefined}
      data-sending={(sending || scaffoldingGame) || undefined}
      aria-label={
        editingQueuedId
          ? t('Save queued message')
          : isRunning
            ? t(followUpBehavior === 'queue' ? 'Queue message' : 'Steer')
            : t('Send')
      }
      disabled={!canSubmit}
      onClick={() => void handleSubmit()}
      icon={
        <RemixIcon
          name={
            (sending || scaffoldingGame)
              ? 'loader-4-line'
              : editingQueuedId
                ? 'check-line'
                : (activeMode?.id === 'design' || activeMode?.id === 'motion')
                  ? 'arrow-up-line'
                  : 'arrow-right-line'
          }
          size={18}
        />
      }
    />
  );
  const artifactCount = chat?.artifacts.length ?? 0;


  const gameHeroOnScreen = activeMode?.id === 'game' && !chat?.messages.length && !pendingSubmission && !isExternalHandoffReady;
  const designIntegratedComposer = activeMode?.id === 'design' && !isExternalHandoffReady;
  const motionIntegratedComposer = activeMode?.id === 'motion' && !isExternalHandoffReady;
  // Inside a Game Studio conversation the composer stays plain (attach, agent, send): the game's options
  // were picked on the landing page and still travel with each message.
  const gameConversation = activeMode?.id === 'game' && !gameHeroOnScreen;
  const openTopBarResourcePicker = (category: ResourceCategoryTab) => {
    setMentionCategory(mapResourceTabToMentionCategory(category));
    setMentionMenuSource('plus');
    setMentionQuery('');
    setMentionMenuOpen(true);
  };
  const openTopBarModelSettings = () => {
    if (onOpenModelSettings) onOpenModelSettings();
    else onOpenAgentSettings();
  };
  const modeTopBar = activeMode && !isExternalHandoffReady && !designIntegratedComposer ? (
      <ModeComposerTopBar
        active={active}
        modeId={activeMode.id}
        options={modeOptions}
        attachments={attachments}
        disabled={sending || hasPendingApproval}
        // The Game Studio hero owns the money-making game switch while it is on screen.
        showPlayableAdSwitch={!gameHeroOnScreen}
        onChange={changeLandingOptions}
        onCatalogChange={handleCatalogChange}
        onOpenResourcePicker={openTopBarResourcePicker}
        onOpenModelSettings={openTopBarModelSettings}
      />
  ) : null;
  const designHeaderBar = designIntegratedComposer ? (
    <ModeComposerTopBar
      active={active}
      modeId="design"
      designSlot="header"
      options={modeOptions}
      attachments={attachments}
      disabled={sending || hasPendingApproval}
      onChange={changeLandingOptions}
      onOpenResourcePicker={openTopBarResourcePicker}
      onOpenModelSettings={openTopBarModelSettings}
    />
  ) : null;
  const designFooterControls = designIntegratedComposer ? (
    <ModeComposerTopBar
      active={active}
      modeId="design"
      designSlot="footer"
      options={modeOptions}
      attachments={attachments}
      disabled={sending || hasPendingApproval}
      onChange={changeLandingOptions}
      onCatalogChange={handleCatalogChange}
      onOpenResourcePicker={openTopBarResourcePicker}
      onOpenModelSettings={openTopBarModelSettings}
    />
  ) : null;

  return (
    <section
      className="om-sa-stream"
      data-mode={activeMode?.id || undefined}
      aria-label={t('Super Agent conversation')}
      onDragOver={event => {
        if (hasPendingApproval) return;
        if (event.dataTransfer?.types?.includes('Files')) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setDragging(false);
        }
      }}
      onDrop={event => {
        event.preventDefault();
        setDragging(false);
        if (hasPendingApproval) return;
        void collectDroppedFiles(event.dataTransfer).then(files => handleFilesUpload(files));
      }}
    >
      {dragging && (
        <div className="om-sa-drop-overlay" aria-hidden="true">
          <RemixIcon name="upload-2-line" size={28} />
          <strong>{t('Drop files or folders to attach to this conversation')}</strong>
        </div>
      )}

      {!hideGameLandingHeader && <header className="om-sa-stream-head">
        <div className="om-sa-stream-head-left">
          {onBack && <WorkspaceBack inline fallback={onBack} />}
          {!sidebarOpen && (
            <Tooltip label={t('Open sidebar')}>
              <IconButton
                variant="ghost"
                className="motion-icon-button"
                aria-label={t('Open sidebar')}
                onClick={onOpenSidebar}
                icon={<RemixIcon name="side-bar-line" size={16} />}
              />
            </Tooltip>
          )}
          {showHeaderModelPicker && (
            <>
              <AgentModelPicker
                open={headerModelMenuOpen}
                onOpenChange={setHeaderModelMenuOpen}
                side="bottom"
                disabled={busy || sending}
                selection={selection}
                activeAgent={activeAgent}
                activeRuntime={activeRuntime}
                runtimes={runtimes}
                runtimeOnline={runtimeOnline}
                engineChoices={engineChoices}
                noRunnableAgent={agentsLoaded && runnableEngines.length === 0}
                browsingEngine={browsingEngine}
                inspectingEngine={inspectingEngine}
                onBrowseEngine={setBrowsingEngine}
                onChangeSelection={onChangeSelection}
                onOpenRuntimeSettings={onOpenRuntimeSettings}
                onOpenAgentSettings={onOpenAgentSettings}
                mediaToolsExpected={!codingConversation}
              />
              {chat && <span className="om-app-agent-header-sep" aria-hidden="true" />}
            </>
          )}
          {chat && renaming ? (
            <form
              className="om-sa-head-rename"
              onSubmit={event => {
                event.preventDefault();
                const next = draftTitle.trim();
                setRenaming(false);
                if (next && next !== chat.title) void onRenameChat(next);
              }}
            >
              {headerIntentIcon}
              <input
                autoFocus
                maxLength={100}
                value={draftTitle}
                aria-label={t('Conversation name')}
                onFocus={event => event.currentTarget.select()}
                onChange={event => setDraftTitle(event.target.value)}
                onBlur={() => {
                  if (cancelRenameRef.current) {
                    cancelRenameRef.current = false;
                    return;
                  }
                  const next = draftTitle.trim();
                  setRenaming(false);
                  if (next && next !== chat.title) void onRenameChat(next);
                }}
                onKeyDown={event => {
                  if (event.key === 'Escape') {
                    cancelRenameRef.current = true;
                    setRenaming(false);
                  }
                }}
              />
            </form>
          ) : chat ? (
            <Button
              variant="plain"
              type="button"
              className="om-sa-stream-title"
              title={isGameHeader ? t('Rename conversation') : undefined}
              onClick={() => {
                setDraftTitle(chat.title);
                setRenaming(true);
              }}
            >
              {headerIntentIcon}
              <span>{chat.title}</span>
              {!isGameHeader && <RemixIcon name="edit-line" size={12} />}
            </Button>
          ) : null}
          {chat && !renaming && chat.projectDir && !isInternalManagedStorageDir(chat.projectDir) && (
            chat.intent === 'coding'
            || Boolean(chat.workingDir)
            || !/^(?:games|design|projects|work)\/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(compactDirLabel(chat.projectDir))
          ) && (
            <Tooltip label={t('Project directory: {path}', { path: chat.projectDir })}>
              <Button
                variant="plain"
                type="button"
                className="om-sa-head-dir-btn"
                aria-label={t('Copy project directory')}
                onClick={() => onCopyText(chat.projectDir!)}
              >
                <RemixIcon name="folder-line" size={13} />
                <span>{compactDirLabel(chat.projectDir)}</span>
              </Button>
            </Tooltip>
          )}
          {chat && (chat.state !== 'idle' || hasPendingApproval) && (() => {
            const headerState = hasPendingApproval ? 'waiting' : chat.state;
            if (headerState === 'running') return null;
            return (
              <span
                className="om-badge om-sa-head-status-badge"
                data-state={headerState}
              >
                {headerState === 'waiting' && (
                  <span className="om-sa-head-status-icon" aria-hidden="true">
                    <RemixIcon name="shield-check-line" size={12} />
                  </span>
                )}
                <span>{t(headerState === 'waiting' ? 'Approval needed' : headerState === 'failed' ? 'Stopped' : 'Cancelled')}</span>
              </span>
            );
          })()}
        </div>

        <div className="om-sa-stream-head-actions">
          <Tooltip label={artifactCount > 0 ? `${t('Artifact Viewer')} (${artifactCount})` : t('Artifact Viewer')}>
            <IconButton
              variant="plain"
              className="om-sa-head-icon-btn om-sa-viewer-toggle"
              aria-label={t('Artifact Viewer')}
              aria-pressed={viewerOpen}
              data-active={viewerOpen || undefined}
              onClick={onToggleViewer}
              icon={<RemixIcon name="layout-column-line" size={16} />}
            />
          </Tooltip>
        </div>
      </header>}

      {active && isGameStudioRoute && hasGameLanding && <GameStudioEntry />}

      <div
        ref={listRef}
        className="om-sa-messages"
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
        }}
      >
        {loading ? (
          <div className="om-sa-loading" role="status" aria-label={t('Loading conversation…')}>
            <OpenDesignLoadingMark height={26} />
            <span className="om-muted">{t('Loading conversation…')}</span>
          </div>
        ) : loadFailed ? (
          <div className="om-empty om-sa-empty-state" role="alert">
            <RemixIcon name="error-warning-line" size={28} />
            <h2>{t('Could not load conversation')}</h2>
            <Button variant="ghost" className="om-button h-auto" onClick={onRetryLoad}>
              <RemixIcon name="refresh-line" size={15} />
              <span>{t('Retry')}</span>
            </Button>
          </div>
        ) : (() => {
          const optimisticMessage: SuperAgentMessage | null = pendingSubmission
            ? {
                id: pendingSubmission.id,
                role: 'user',
                text: pendingSubmission.text,
                createdAt: pendingSubmission.startedAt,
                ...(pendingSubmission.segments?.length ? { segments: pendingSubmission.segments } : {}),
                ...(pendingSubmission.attachments.length ? { attachments: pendingSubmission.attachments } : {}),
                ...(pendingSubmission.contextTags?.length ? { contextTags: pendingSubmission.contextTags } : {}),
              }
            : null;
          const displayChat: SuperAgentChat | null = (() => {
            if (!optimisticMessage) return chat;
            if (!chat) {
              return {
                id: pendingSubmission!.id,
                title: pendingSubmission!.text.slice(0, 60) || t('New conversation'),
                ...(headerPresentation.intent ? { intent: headerPresentation.intent } : {}),
                engine: selection.engine,
                model: selection.model,
                permissionMode,
                createdAt: pendingSubmission!.startedAt,
                updatedAt: pendingSubmission!.startedAt,
                state: 'running',
                turnActivity: {
                  phase: 'connecting',
                  label: activeAgent?.label ?? selection.engine,
                  startedAt: pendingSubmission!.startedAt,
                  updatedAt: pendingSubmission!.startedAt,
                },
                messages: [optimisticMessage],
                artifacts: [],
                approvals: [],
              };
            }
            const lastMsg = chat.messages[chat.messages.length - 1];
            const alreadyPresent = lastMsg?.role === 'user' && lastMsg.text.trim() === optimisticMessage.text.trim();
            if (alreadyPresent) return chat;
            return {
              ...chat,
              messages: [...chat.messages, optimisticMessage],
              turnActivity: chat.turnActivity ?? {
                phase: 'connecting',
                label: activeAgent?.label ?? chat.engine,
                startedAt: pendingSubmission!.startedAt,
                updatedAt: pendingSubmission!.startedAt,
              },
            };
          })();
          return (
          <div key={displayChat?.id ?? (externalMirrorGame ? `external:${externalMirrorGame.id}` : (activeMode?.id ?? 'welcome'))} className="om-sa-stream-transition">
            {isExternalMirrorView && externalMirrorGame ? (
              <ExternalMcpHandoffPanel
                game={externalMirrorGame}
                viewerOpen={viewerOpen}
                takingOver={takingOverExternalGame}
                onTakeOver={game => onTakeOverExternalGame?.(game)}
                onOpenPreview={() => onOpenExternalMirrorPreview?.()}
              />
            ) : !displayChat?.messages.length ? (
              displayChat?.externalHandoff ? (
                <ExternalHandoffReadyPanel
                  handoff={displayChat.externalHandoff}
                  onPickPrompt={prompt => {
                    if (sending || scaffoldingGame || submittingRef.current) return;
                    setText(prompt);
                    composerRef.current?.setPlainText(prompt);
                    focusEditor();
                  }}
                />
              ) : activeMode ? (
            <ModeResourceShowcase
              active={active}
              browseGameTemplates={browseGameTemplates}
              mode={activeMode}
              attachments={attachments}
              composerText={text}
              modeOptions={modeOptions}
              playingGameId={playingGameId}
              onChangeModeOptions={changeLandingOptions}
              onToggleAttachment={toggleResourceAttachment}
              onPlayGame={onPlayGame}
              onDeployGame={onDeployGame}
              onRemixGame={onRemixGame}
              latestRemixedGame={latestRemixedGame}
              onSurpriseMe={onSurpriseMe}
              onPreloadGameFeed={onPreloadGameFeed}
              composer={activeMode.id === 'coding'
                ? <div className="om-sa-composer-placement" ref={mountComposer} />
                : <DockableModeComposer ref={dockRef} scrollRef={listRef} mountEditor={mountComposer}
                    focusEditor={focusEditor} templateRevision={templateRevision}
                    remixGlow={remixBorderGlow && activeMode.id === 'game'}
                    onDismissRemixGlow={dismissRemixGlow}
                    onComposerFocusCapture={handleComposerFocusCapture}
                    preview={text.trim() || getModeComposerPlaceholder(activeMode, modeOptions, t)}
                    action={sendAction} />}
              onApplyTemplate={handleApplyTemplate}
              onFocusComposer={focusModeComposer}
              onPickPrompt={(prompt, meta) => {
                if (sending || scaffoldingGame || submittingRef.current) return;
                setText(prompt);
                composerRef.current?.setPlainText(prompt);
                focusModeComposer();
                applyPickedPromptMeta(meta);
                if (meta?.autoSend && !busy) {
                  setAutoSendPromptTick(value => value + 1);
                }
              }}
              onOpenAllResources={category => {
                focusModeComposer();
                setMentionCategory(mapResourceTabToMentionCategory(category ?? 'all'));
                setMentionMenuSource('plus');
                setMentionQuery('');
                setMentionMenuOpen(true);
              }}
              onOpenGameStudio={onOpenGameStudio}
              onOpenMotionEditor={onOpenMotionEditor}
              motionEditorDisabled={motionEditorDisabled}
              onStartMotionScenario={onStartMotionScenario}
              onClose={exitActiveMode}
            />
          ) : (
            <CreationHome
              active={active}
              onEnterMode={(mode, designModule, options) => {
                enterMode(mode, designModule, options);
                if (mode === 'game' && onOpenGameStudio) {
                  onOpenGameStudio();
                  return;
                }
                if (mode === 'design') {
                  onChangeRequestedMode?.('design', designModule ?? null);
                }
                focusEditor();
              }}
            />
          )
        ) : (
          <>
          {displayChat && (
          <Suspense fallback={<div className="om-sa-loading"><OpenDesignLoadingMark height={26} /></div>}>
            <LazyExecutionTimeline
              chat={displayChat}
              busy={busy || Boolean(pendingSubmission)}
              sending={sending || scaffoldingGame || Boolean(pendingSubmission)}
              hideApprovals
              continueDisabled={sending || scaffoldingGame || busy || hasPendingApproval || runnableEngines.length === 0}
              engineLabel={effectiveAgents.find(a => a.id === displayChat.engine)?.label ?? displayChat.engine}
              activeViewerArtifactId={activeViewerArtifactId}
              onOpenArtifactId={onOpenArtifactId}
              onOpenChangedFile={onOpenChangedFile}
              onPreviewAttachment={onPreviewAttachment}
              onOpenFilePath={onOpenFilePath}
              onOpenWebUrl={onOpenWebUrl}
              onCopyText={onCopyText}
              onNotify={onNotify}
              onRateTurn={onRateTurn}
              onOpenAccountSettings={onOpenAccountSettings}
              onTriggerActionCard={onTriggerActionCard}
              onResumeAfterAccount={onResumeAfterAccount}
              onOpenActionCardSettings={onOpenActionCardSettings}
              onOpenInDesignStudio={onOpenInDesignStudio}
              onOpenInMotionStudio={onOpenInMotionStudio}
              onOpenInAssets={onOpenInAssets}
              onOpenInBrandKit={onOpenInBrandKit}
              onApprove={onApprove}
              onContinue={() => void onSend(t('Continue from where you stopped and finish the task.'))}
              agentRecovery={authRecovery}
              onSignInAgent={signInTarget ? () => setSignInAgentId(signInTarget.id) : undefined}
              onSwitchAgent={engineId => void resendFailedTurn(engineId)}
              onRetryTurn={() => void resendFailedTurn()}
            />
            <SuspenseMountSignal onMount={scrollTimelineToBottom} />
          </Suspense>
          )}
          {(() => {
            // The note follows the game in the viewer; with none on screen it keeps the last game this
            // conversation showed, so a hand-off does not vanish when the viewer closes. Its buttons act
            // on that game, never on whatever else the viewer holds.
            const gameIdOf = (item?: SuperAgentArtifact) => item?.kind === 'game-project' ? item.projectId || item.id.replace(/^game:/, '') : null;
            const shown = activeArtifacts?.find(item => item.id === activeViewerArtifactId);
            const chatKey = displayChat.id;
            const shownGameId = gameIdOf(shown);
            if (shownGameId) lastNoteGameRef.current.set(chatKey, shownGameId);
            // After a reload nothing is remembered yet: take the latest copy among this conversation's own
            // artifacts that has a hand-off whose request this conversation sent.
            const restoredGameId = (() => {
              const edits = getRemixState().agentEdits;
              const sent = (prompt: string) => displayChat.messages.some(message => message.role === 'user' && message.text === prompt);
              return (activeArtifacts ?? [])
                .map(item => gameIdOf(item))
                .filter((id): id is string => Boolean(id && edits[id] && sent(edits[id].prompt)))
                .sort((a, b) => edits[b].startedAt - edits[a].startedAt)[0] ?? null;
            })();
            const noteGameId = shownGameId ?? lastNoteGameRef.current.get(chatKey) ?? restoredGameId;
            if (!shownGameId && noteGameId) lastNoteGameRef.current.set(chatKey, noteGameId);
            const noteArtifact = noteGameId ? activeArtifacts?.find(item => gameIdOf(item) === noteGameId) : undefined;
            const onScreen = Boolean(shownGameId && shownGameId === noteGameId);
            return (
          <GameRemixChatNote
            gameId={noteGameId}
            busy={busy || sending}
            failed={displayChat.state === 'failed' || displayChat.state === 'cancelled'}
            wasSent={(prompt, since) => displayChat.messages.some(message => message.role === 'user' && message.text === prompt && message.createdAt >= since - 5000)}
            onSendBindsChat={Boolean(noteArtifact && onSendGamePrompt)}
            chatId={displayChat.id}
            wasQueued={prompt => queuedMessages.some(item => item.text === prompt)}
            onSend={prompt => (noteArtifact && onSendGamePrompt ? onSendGamePrompt(noteArtifact, prompt) : onSend(prompt, { followUpBehavior: 'queue' }))}
            onShare={onScreen
              ? () => document.querySelector<HTMLButtonElement>('.om-sa-viewer-toolbar .om-sa-share-trigger')?.click()
              : noteArtifact ? () => {
                // Open the game first; the share panel opens once the viewer shows that very game.
                pendingShareRef.current = { chatId: displayChat.id, artifactId: noteArtifact.id, at: Date.now() };
                onOpenArtifactId(noteArtifact.id);
              } : undefined}
            onReplay={onScreen
              ? () => document.querySelector<HTMLButtonElement>('.om-sa-viewer-toolbar [aria-label="' + t('Reload') + '"]')?.click()
              : noteArtifact ? () => onOpenArtifactId(noteArtifact.id) : undefined}
          />
            );
          })()}
          {signInDialogAgent && (
            <AgentLaunchDialog
              choice={{ agent: signInDialogAgent.id, model: 'default' }}
              agent={signInDialogAgent}
              action="login"
              onClose={() => {
                const agentId = signInDialogAgent.id;
                setSignInAgentId(null);
                void gatewayRequest(`settings/agents/${agentId}/inspect`, 'POST', {})
                  .catch(() => undefined)
                  .finally(() => notifyAgentsChanged());
              }}
            />
          )}
          </>
            )}
          </div>
          );
        })()}
      </div>

      {!hasModeLanding && !isExternalMirrorView && <div className="om-sa-composer-placement" ref={mountComposer} />}
      {createPortal(<div className="om-sa-composer-wrap">
        {hasPendingApproval && (
          <div className="om-sa-approval-dock" role="region" aria-label={t('Approval needed')}>
            <Suspense fallback={null}>
              {pendingApprovals.map(approval => (
                <LazyApprovalCard
                  key={approval.id}
                  approval={approval}
                  sending={sending || scaffoldingGame}
                  onApprove={onApprove}
                />
              ))}
              <SuspenseMountSignal onMount={scrollApprovalToBottom} />
            </Suspense>
          </div>
        )}
        {queuedMessages.length > 0 && (
          <div className="om-sa-queue-panel" role="region" aria-label={t('Queued Messages')}>
            <Button
              variant="plain"
              type="button"
              className="om-sa-queue-head"
              aria-expanded={!queueCollapsed}
              onClick={() => setQueueCollapsed(prev => !prev)}
            >
              <span className="om-sa-queue-title">{t('Queued Messages')}</span>
              <span className="om-sa-queue-count">{queuedMessages.length}</span>
              <span className="om-sa-queue-subtitle">
                {t(isRunning ? 'Sends after agent finishes working' : 'Waiting to send')}
              </span>
              <span className="om-sa-queue-chevron" data-collapsed={queueCollapsed || undefined} aria-hidden="true">
                <RemixIcon name="arrow-down-s-line" size={16} />
              </span>
            </Button>
            {!queueCollapsed && (
              <div className="om-sa-queue-list">
                {queuedMessages.map(item => {
                  const isEditingThis = editingQueuedId === item.id;
                  const hasMeta = isEditingThis || Boolean(item.contextTags?.length) || Boolean(item.attachments?.length);
                  return (
                    <div key={item.id} className="om-sa-queue-row" data-editing={isEditingThis || undefined}>
                      <div className="om-sa-queue-main">
                        <p className="om-sa-queue-text" title={item.text}>{item.text}</p>
                        {hasMeta && (
                          <div className="om-sa-queue-meta">
                            {isEditingThis && (
                              <span className="om-sa-queue-tag" data-tone="editing">
                                <RemixIcon name="edit-line" size={11} />
                                <span>{t('Editing')}</span>
                              </span>
                            )}
                            {item.contextTags?.slice(0, 3).map((tag, idx) => (
                              <span key={`${tag.label}-${idx}`} className="om-sa-queue-tag">
                                {tag.icon && <RemixIcon name={tag.icon} size={11} />}
                                <span>{tag.label}</span>
                              </span>
                            ))}
                            {(item.contextTags?.length ?? 0) > 3 && (
                              <span className="om-sa-queue-tag">+{item.contextTags!.length - 3}</span>
                            )}
                            {item.attachments?.slice(0, 2).map(att => (
                              <span key={resourceKey(att)} className="om-sa-queue-tag">
                                <RemixIcon name={resourceIcon(att)} size={11} />
                                <span>{att.title}</span>
                              </span>
                            ))}
                            {(item.attachments?.length ?? 0) > 2 && (
                              <span className="om-sa-queue-tag">+{item.attachments!.length - 2}</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="om-sa-queue-actions">
                        <Tooltip label={t('Send Now')}>
                          <IconButton
                            variant="plain"
                            className="om-sa-queue-action-btn"
                            aria-label={t('Send Now')}
                            disabled={sending || hasPendingApproval}
                            onClick={() => {
                              if (isEditingThis) setEditingQueuedId(null);
                              void onSendQueuedNow?.(item.id);
                            }}
                            icon={<RemixIcon name="arrow-right-line" size={15} />}
                          />
                        </Tooltip>
                        <Tooltip label={t('Edit')}>
                          <IconButton
                            variant="plain"
                            className="om-sa-queue-action-btn"
                            aria-label={t('Edit')}
                            disabled={sending || hasPendingApproval}
                            onClick={() => handleStartEditQueued(item)}
                            icon={<RemixIcon name="edit-line" size={15} />}
                          />
                        </Tooltip>
                        <Tooltip label={t('Delete')}>
                          <IconButton
                            variant="plain"
                            className="om-sa-queue-action-btn"
                            data-tone="danger"
                            aria-label={t('Delete')}
                            disabled={sending}
                            onClick={() => {
                              if (isEditingThis) handleCancelEditQueued();
                              void onDeleteQueued?.(item.id);
                            }}
                            icon={<RemixIcon name="delete-bin-line" size={15} />}
                          />
                        </Tooltip>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {agentsLoaded && !runnableEngines.length && showHostHandoff && launchHostAgent && (
          <HostAppHandoff
            hostAgent={launchHostAgent}
            idea={gameBrief || text}
            onCopied={copied => onHostPromptCopied?.(copied)}
            onConfigure={onOpenAgentSettings}
          />
        )}
        {agentsLoaded && !runnableEngines.length && !showHostHandoff && (
          <div className="om-sa-agent-banner">
            <RemixIcon name="plug-line" size={15} />
            <span>
              {t(
                !localDirectAvailable || (activeRuntime && activeRuntime.kind !== 'local-direct')
                  ? 'Connect a local machine via the Bridge script or add a Custom Agent Service to run Super Agent.'
                  : 'Install and sign in to Codex or Claude Code to run Super Agent.',
              )}
            </span>
            <Button
              variant="ghost"
              className="om-button h-auto"
              onClick={
                !localDirectAvailable || (activeRuntime && activeRuntime.kind !== 'local-direct')
                  ? (onOpenRuntimeSettings ?? onOpenAgentSettings)
                  : onOpenAgentSettings
              }
            >
              {t(
                !localDirectAvailable || (activeRuntime && activeRuntime.kind !== 'local-direct')
                  ? 'Connect Agent Runtime'
                  : 'Configure Local Agent',
              )}
            </Button>
          </div>
        )}

        {activeMode?.id !== 'game' && !designIntegratedComposer && !motionIntegratedComposer && modeTopBar}

        <div
          ref={composerShellRef}
          className="om-sa-composer"
          data-design-integrated={designIntegratedComposer || undefined}
          data-motion-integrated={motionIntegratedComposer || undefined}
          data-approval-pending={hasPendingApproval || undefined}
          data-editing-queued={Boolean(editingQueuedId) || undefined}
          data-remix-glow={(!hasModeLanding || activeMode?.id === 'coding') && remixBorderGlow ? 'true' : undefined}
          onPointerEnter={remixBorderGlow ? dismissRemixGlow : undefined}
          onMouseEnter={remixBorderGlow ? dismissRemixGlow : undefined}
          onPointerDownCapture={remixBorderGlow ? dismissRemixGlow : undefined}
          onKeyDownCapture={remixBorderGlow ? dismissRemixGlow : undefined}
          onFocusCapture={remixBorderGlow ? handleComposerFocusCapture : undefined}
        >
          {(!hasModeLanding || activeMode?.id === 'coding') && templateRevision > 0 && (
            <span key={templateRevision} className="om-sa-template-sweep" aria-hidden="true" />
          )}
          {(!hasModeLanding || activeMode?.id === 'coding') && remixBorderGlow && (
            <span className="om-sa-remix-glow" data-testid="composer-remix-glow" aria-hidden="true" />
          )}
          {(gameHeroOnScreen || motionIntegratedComposer) && modeTopBar}
          {designHeaderBar}
          {hasPendingApproval && (
            <div className="om-sa-composer-approval-notice" role="status" aria-live="polite">
              <span className="om-sa-composer-approval-icon" aria-hidden="true">
                <RemixIcon name="error-warning-line" size={15} />
              </span>
              <span className="om-sa-composer-approval-text">
                {pendingApprovals.length === 1
                  ? t('Confirm the pending action above before sending your next message')
                  : t('Confirm {count} pending actions above before sending your next message', { count: pendingApprovals.length })}
              </span>
            </div>
          )}
          {editingQueuedId && !hasPendingApproval && (
            <div className="om-sa-composer-edit-banner" role="status">
              <span className="om-sa-composer-edit-info">
                <RemixIcon name="edit-line" size={14} />
                <span>{t('Editing queued message')}</span>
              </span>
              <Button
                variant="plain"
                type="button"
                className="om-sa-composer-edit-cancel"
                onClick={handleCancelEditQueued}
              >
                {t('Cancel')}
              </Button>
            </div>
          )}
          {(() => {
            const inlineKeySet = new Set(inlineMentions.map(resourceKey));
            const trayAttachments = attachments.filter(att => !inlineKeySet.has(resourceKey(att)));
            const hasGameTemplateChip = activeMode?.id === 'game' && Boolean(modeOptions.gameTemplate);
            const totalTrayCount = trayAttachments.length + (hasGameTemplateChip ? 1 : 0);
            if (totalTrayCount === 0) {
              return null;
            }
            return (
              <div className="om-sa-composer-chips">
                {hasGameTemplateChip && modeOptions.gameTemplate && (() => {
                  const tpl = modeOptions.gameTemplate;
                  const tplTitle = localizedGameTitle(tpl, locale);
                  return (
                    <span className="om-sa-attachment-chip om-sa-game-remix-chip">
                      <ResourceThumbImage
                        className="om-sa-attachment-thumb"
                        src={coverUrl(tpl)}
                        fallback={<RemixIcon name="gamepad-line" size={13} />}
                      />
                      <span>{t('Remix · {title}', { title: tplTitle })}</span>
                      <IconButton
                        variant="plain"
                        className="om-sa-chip-remove"
                        aria-label={t('Remove {title}', { title: tplTitle })}
                        onClick={() => changeLandingOptions({ gameTemplate: null })}
                        icon={<RemixIcon name="close-line" size={12} />}
                      />
                    </span>
                  );
                })()}
                {trayAttachments.map(att => {
                  const key = resourceKey(att);
                  const isBrowserAnnotation = att.kind === 'browser-annotation';
                  const chipTitle = isBrowserAnnotation
                    ? (att.annotation?.comment || att.title)
                    : att.title;
                  const tooltipLabel = isBrowserAnnotation
                    ? [
                        att.annotation?.element?.componentName,
                        att.annotation?.element?.selector,
                        att.annotation?.pageUrl || att.subtitle,
                      ].filter(Boolean).join(' · ')
                    : '';
                  if (!isBrowserAnnotation) {
                    return (
                      <span key={key} className="om-sa-attachment-chip">
                        <Button
                          variant="plain"
                          type="button"
                          className="om-sa-chip-main"
                          onClick={() => onPreviewAttachment(att)}
                        >
                          <RemixIcon name={resourceIcon(att)} size={13} />
                          <span>{chipTitle}</span>
                        </Button>
                        <IconButton
                          variant="plain"
                          className="om-sa-chip-remove"
                          aria-label={t('Remove {title}', { title: chipTitle })}
                          onClick={() =>
                            onAttachmentsChange(attachments.filter(item => resourceKey(item) !== key))
                          }
                          icon={<RemixIcon name="close-line" size={12} />}
                        />
                      </span>
                    );
                  }

                  const annot = att.annotation;
                  const previewUrl = resourceImagePreviewUrl(att);
                  const sourceLoc = annot?.element?.sourceFile
                    ? `${annot.element.sourceFile}${typeof annot.element.sourceLine === 'number' ? `:${annot.element.sourceLine}` : ''}`
                    : '';
                  const chipTrigger = (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-sa-chip-main"
                      aria-label={chipTitle}
                    >
                      <ResourceThumbImage
                        className="om-sa-attachment-thumb"
                        src={previewUrl}
                        fallback={<RemixIcon name={resourceIcon(att)} size={13} />}
                      />
                      <span>{chipTitle}</span>
                    </Button>
                  );

                  return (
                    <span
                      key={key}
                      className="om-sa-attachment-chip"
                      data-kind="browser-annotation"
                    >
                      <Popover
                        open={previewingChipKey === key}
                        onOpenChange={open => setPreviewingChipKey(open ? key : null)}
                        side="top"
                        align="start"
                        tooltip={tooltipLabel || undefined}
                        aria-label={chipTitle}
                        className="om-sa-annot-preview-popover"
                        trigger={chipTrigger}
                      >
                        <div className="om-sa-annot-preview-body">
                          {previewUrl && (
                            <img className="om-sa-annot-preview-img" src={previewUrl} alt={chipTitle} />
                          )}
                          <div className="om-sa-annot-preview-meta">
                            <strong>{chipTitle}</strong>
                            {(annot?.element?.componentName || annot?.element?.selector) && (
                              <code>
                                {annot.element.componentName ? `${annot.element.componentName} · ` : ''}
                                {annot.element.selector}
                              </code>
                            )}
                            {sourceLoc && <small className="om-sa-annot-preview-source">{sourceLoc}</small>}
                            {annot?.region && (
                              <small>
                                {annot.region.width}×{annot.region.height} @ {annot.region.x},{annot.region.y}
                              </small>
                            )}
                            {annot?.consoleErrors && annot.consoleErrors.length > 0 && (
                              <pre className="om-sa-annot-preview-logs">
                                {annot.consoleErrors.slice(0, 4).join('\n')}
                              </pre>
                            )}
                            {(annot?.pageUrl || att.subtitle) && (
                              <small className="om-sa-annot-preview-url">{annot?.pageUrl || att.subtitle}</small>
                            )}
                          </div>
                          <div className="om-sa-annot-preview-actions">
                            <Button
                              variant="plain"
                              type="button"
                              className="om-sa-toolbar-btn"
                              onClick={() => {
                                setPreviewingChipKey(null);
                                onPreviewAttachment(att);
                              }}
                            >
                              <RemixIcon name="eye-line" size={13} />
                              <span>{t('Preview')}</span>
                            </Button>
                          </div>
                        </div>
                      </Popover>
                      <IconButton
                        variant="plain"
                        className="om-sa-chip-remove"
                        aria-label={t('Remove {title}', { title: chipTitle })}
                        onClick={() => {
                          if (previewingChipKey === key) setPreviewingChipKey(null);
                          onAttachmentsChange(attachments.filter(item => resourceKey(item) !== key));
                        }}
                        icon={<RemixIcon name="close-line" size={12} />}
                      />
                    </span>
                  );
                })}
                {totalTrayCount > 1 && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-chip-clear"
                  onClick={() => {
                    for (const item of inlineMentions) {
                      composerRef.current?.removeMentionByKey(resourceKey(item));
                    }
                    onAttachmentsChange([]);
                    updateModeOptions({ gameTemplate: null });
                  }}
                >
                  {t('Clear')}
                </Button>
                )}
              </div>
            );
          })()}

          <ComposerMentionMenu
            ref={mentionMenuRef}
            open={mentionMenuOpen && !hasPendingApproval}
            source={mentionMenuSource}
            anchorRef={composerShellRef}
            query={mentionQuery}
            category={mentionCategory}
            currentChatId={chat?.id}
            workingDir={
              activeMode?.id === 'coding' && modeOptions.codingWorkdir.trim()
                && (!chat?.id || modeOptions.codingWorkdir.trim() !== (chat.workingDir ?? '').trim())
                ? modeOptions.codingWorkdir.trim()
                : undefined
            }
            activeArtifacts={activeArtifacts}
            conversations={conversations}
            selected={attachments}
            onQueryChange={setMentionQuery}
            onCategoryChange={setMentionCategory}
            onAttachmentViewChange={view => {
              setMentionQuery('');
              setMentionMenuSource(view);
            }}
            onSelectItem={handleSelectMentionItem}
            onUploadFiles={() => {
              if (mentionMenuSourceRef.current === 'at' || mentionMenuSourceRef.current === 'slash') {
                composerRef.current?.clearTrigger();
              }
              setMentionMenuOpen(false);
              setMentionQuery('');
              uploadInputRef.current?.click();
            }}
            onUploadFolder={() => {
              if (mentionMenuSourceRef.current === 'at' || mentionMenuSourceRef.current === 'slash') {
                composerRef.current?.clearTrigger();
              }
              setMentionMenuOpen(false);
              setMentionQuery('');
              folderInputRef.current?.click();
            }}
            onRunCommand={
              onRunCommand
                ? command => {
                    if (mentionMenuSourceRef.current === 'at' || mentionMenuSourceRef.current === 'slash') {
                      composerRef.current?.clearTrigger();
                    }
                    setMentionMenuOpen(false);
                    setMentionQuery('');
                    onRunCommand(command);
                  }
                : undefined
            }
            onClose={(refocus = true) => {
              setMentionMenuOpen(false);
              if (refocus) requestAnimationFrame(() => composerRef.current?.focus());
            }}
          />

          <ComposerPromptEditor
            ref={composerRef}
            ariaLabel={t('Message Super Agent')}
            placeholder={(() => {
              if (hasPendingApproval) return t('Confirm or decline the pending action above to continue…');
              if (editingQueuedId) return t('Edit queued message…');
              if (isRunning) {
                return followUpBehavior === 'queue'
                  ? t('Queue a follow-up message…')
                  : t('Send a follow-up to steer the current run…');
              }
              if (!activeMode && chat && chat.messages.length > 0) {
                const primaryDeliverable = selectPrimaryDeliverableArtifact(chat.artifacts);
                if (primaryDeliverable) {
                  const rawLabel = (primaryDeliverable.title || chat.title || '').split('·')[0].trim();
                  const shortTitle = rawLabel.length > 18 ? `${rawLabel.slice(0, 18)}…` : rawLabel;
                  if (shortTitle) {
                    return primaryDeliverable.kind === 'game-project'
                      ? t('Continue tuning "{title}" — adjust controls, visuals, levels, or difficulty…', { title: shortTitle })
                      : t('Describe changes for "{title}", or ask a follow-up…', { title: shortTitle });
                  }
                }
              }
              if (showPromptStarters && starterPlaceholderIndex >= 0 && randomInspirations.length > 0) {
                return randomInspirations[starterPlaceholderIndex % randomInspirations.length]
                  ?? getModeComposerPlaceholder(activeMode, modeOptions, t);
              }
              return getModeComposerPlaceholder(activeMode, modeOptions, t);
            })()}
            disabled={loading || hasPendingApproval}
            mentionMenuOpen={mentionMenuOpen}
            onMenuKey={handleMenuKey}
            onChange={handleComposerSnapshotChange}
            onTriggerChange={handleComposerTriggerChange}
            onSubmit={oppositeMeta => {
              const oppositeBehavior =
                oppositeMeta && isRunning && !editingQueuedId
                  ? (followUpBehavior === 'queue' ? 'steer' : 'queue')
                  : undefined;
              void handleSubmit(oppositeBehavior);
            }}
            onCancelEdit={editingQueuedId ? handleCancelEditQueued : undefined}
            onPasteFiles={files => {
              if (!hasPendingApproval) void handleFilesUpload(files);
            }}
            onRestoreMentions={restored => {
              const next = [...attachmentsRef.current];
              for (const item of restored) {
                if (!next.some(existing => resourceKey(existing) === resourceKey(item))) {
                  next.push(item);
                }
              }
              onAttachmentsChange(next.slice(0, 30));
            }}
            onOpenMention={item => onPreviewAttachment(item)}
          />

          <input
            ref={uploadInputRef}
            type="file"
            multiple
            hidden
            onChange={event => void handleFilesUpload(event.target.files)}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            hidden
            onChange={event => void handleFilesUpload(event.target.files)}
          />

          <div className="om-sa-composer-bar">
            <div className="om-sa-composer-tools">
              <IconButton
                variant="plain"
                className="om-sa-composer-icon-btn"
                data-mention-trigger="plus"
                data-active={mentionMenuOpen || undefined}
                aria-label={t('Attach workspace resources')}
                aria-expanded={mentionMenuOpen}
                disabled={uploading || hasPendingApproval}
                onClick={() => {
                  if (mentionMenuOpen && mentionMenuSource !== 'at' && mentionMenuSource !== 'slash') {
                    setMentionMenuOpen(false);
                  } else {
                    setMentionMenuSource(isGameStudioRoute ? 'attachments' : 'plus');
                    setMentionQuery('');
                    setMentionCategory('all');
                    setMentionMenuOpen(true);
                  }
                }}
                icon={<RemixIcon name={uploading ? 'loader-4-line' : 'add-line'} size={18} />}
              />

              {!chat && promptStarters.length > 0 && (
                <Button
                  type="button"
                  variant="plain"
                  className="om-sa-inspire-btn"
                  disabled={loading || sending || scaffoldingGame || hasPendingApproval}
                  onClick={handlePickRandomStarter}
                >
                  <RemixIcon name="sparkling-line" size={14} />
                  <span>{t('Random inspiration')}</span>
                </Button>
              )}

              {active && activeMode && !isGameStudioRoute && !gameConversation && activeMode.id !== 'game' && activeMode.id !== 'design' && (
                <span className="om-sa-active-mode-pill" data-mode={activeMode.id}>
                  <Select
                    appearance="boxed"
                    modal={false}
                    label={t('Creation mode')}
                    value={activeMode.id}
                    onCommit={switchActiveMode}
                    disabled={sending || scaffoldingGame || hasPendingApproval}
                    className="om-sa-mode-select"
                    popupClassName="om-sa-creation-mode-menu"
                    options={COMPOSER_MODES.map(mode => ({
                      value: mode.id,
                      label: t(mode.label),
                      icon: <RemixIcon name={mode.icon} size={13} />,
                    }))}
                  />
                  <IconButton
                    variant="plain"
                    className="om-sa-chip-remove"
                    aria-label={t('Clear mode')}
                    onClick={exitActiveMode}
                    icon={<RemixIcon name="close-line" size={12} />}
                  />
                </span>
              )}

              {activeMode && !gameConversation && (
                <ModeComposerControls
                  active={active}
                  modeId={activeMode.id}
                  options={modeOptions}
                  disabled={sending || hasPendingApproval}
                  onChange={updateModeOptions}
                />
              )}

              {!(designIntegratedComposer && modeOptions.designFormat === 'image') && (
                <AgentModelPicker
                  open={modelMenuOpen}
                  onOpenChange={setModelMenuOpen}
                  disabled={busy || sending}
                  selection={selection}
                  activeAgent={activeAgent}
                  activeRuntime={activeRuntime}
                  runtimes={runtimes}
                  runtimeOnline={runtimeOnline}
                  engineChoices={engineChoices}
                  noRunnableAgent={agentsLoaded && runnableEngines.length === 0}
                  browsingEngine={browsingEngine}
                  inspectingEngine={inspectingEngine}
                  onBrowseEngine={setBrowsingEngine}
                  onChangeSelection={onChangeSelection}
                  onOpenRuntimeSettings={onOpenRuntimeSettings}
                  onOpenAgentSettings={onOpenAgentSettings}
                  mediaToolsExpected={!codingConversation}
                />
              )}

              {designFooterControls}
            </div>

            <div className="om-sa-composer-send">
              {designIntegratedComposer && modeOptions.designFormat === 'image' && (
                <span className="om-sa-design-agent-compact">
                  <AgentModelPicker
                    open={modelMenuOpen}
                    onOpenChange={setModelMenuOpen}
                    disabled={busy || sending}
                    selection={selection}
                    activeAgent={activeAgent}
                    activeRuntime={activeRuntime}
                    runtimes={runtimes}
                    runtimeOnline={runtimeOnline}
                    engineChoices={engineChoices}
                    noRunnableAgent={agentsLoaded && runnableEngines.length === 0}
                    browsingEngine={browsingEngine}
                    inspectingEngine={inspectingEngine}
                    onBrowseEngine={setBrowsingEngine}
                    onChangeSelection={onChangeSelection}
                    onOpenRuntimeSettings={onOpenRuntimeSettings}
                    onOpenAgentSettings={onOpenAgentSettings}
                    mediaToolsExpected={!codingConversation}
                  />
                </span>
              )}
              <Popover
                open={approvalMenuOpen}
                onOpenChange={setApprovalMenuOpen}
                side="top"
                align="end"
                tooltip={t('Approval mode')}
                aria-label={t('Agent settings')}
                className="om-agent-settings-popover om-sa-settings-popover"
                trigger={
                  <IconButton
                    variant="plain"
                    className="om-sa-composer-icon-btn om-sa-settings-trigger"
                    data-active={permissionMode === 'auto' || undefined}
                    aria-label={t('Agent settings')}
                    disabled={sending || hasPendingApproval}
                    icon={<RemixIcon name="shield-check-line" size={17} />}
                  />
                }
              >
                <div className="om-sa-popover-body">
                  <div className="om-sa-popover-field">
                    <span className="om-sa-popover-label">{t('Approval mode')}</span>
                    <div className="om-sa-popover-segment" role="group" aria-label={t('Approval mode')}>
                      <Button
                        variant="plain"
                        type="button"
                        className="om-sa-popover-seg-btn"
                        aria-pressed={permissionMode === 'on-request'}
                        data-active={permissionMode === 'on-request' || undefined}
                        onClick={() => onChangePermissionMode('on-request')}
                      >
                        <RemixIcon name="shield-check-line" size={14} />
                        <span>{t('Ask before paid/shell actions')}</span>
                      </Button>
                      <Button
                        variant="plain"
                        type="button"
                        className="om-sa-popover-seg-btn"
                        aria-pressed={permissionMode === 'auto'}
                        data-active={permissionMode === 'auto' || undefined}
                        onClick={() => onChangePermissionMode('auto')}
                      >
                        <RemixIcon name="sparkling-line" size={14} />
                        <span>{t('Auto-approve tool runs')}</span>
                      </Button>
                    </div>
                  </div>
                  <div className="om-sa-popover-links">
                    <Button
                      variant="plain"
                      type="button"
                      className="om-sa-popover-link-row"
                      onClick={() => {
                        setApprovalMenuOpen(false);
                        onOpenAgentSettings();
                      }}
                    >
                      <span className="om-sa-tone-icon" data-tone="agent" aria-hidden="true">
                        <RemixIcon name="robot-line" size={15} />
                      </span>
                      <span>{t('Manage Local Agents')}</span>
                      <RemixIcon name="arrow-right-up-line" size={14} />
                    </Button>
                    <Button
                      variant="plain"
                      type="button"
                      className="om-sa-popover-link-row"
                      onClick={() => {
                        setApprovalMenuOpen(false);
                        onOpenMcp();
                      }}
                    >
                      <span className="om-sa-tone-icon" data-tone="video" aria-hidden="true">
                        <RemixIcon name="plug-line" size={15} />
                      </span>
                      <span>{t('MCP guide')}</span>
                      <RemixIcon name="arrow-right-up-line" size={14} />
                    </Button>
                  </div>
                </div>
              </Popover>

              {busy && (
                <IconButton
                  variant="plain"
                  className="om-sa-send-btn"
                  data-stop
                  aria-label={t('Stop')}
                  disabled={sending}
                  onClick={onStop}
                  icon={<RemixIcon name="checkbox-blank-fill" size={14} />}
                />
              )}

              {sendAction}
            </div>
          </div>
        </div>
        {showPromptStarters && promptStarters.length > 0 && (
          <div className="om-sa-prompt-starters" role="group" aria-label={t('Quick start prompts')}>
            {promptStarters.slice(0, 4).map((starter, index) => (
              <Button
                key={starter.id}
                type="button"
                variant="plain"
                className="om-sa-prompt-starter-card"
                data-active={selectedStarterId === starter.id && text.trim() === starter.prompt.trim() ? 'true' : undefined}
                onClick={() => applyStarterPrompt(starter)}
              >
                <img
                  className="om-sa-prompt-starter-thumb"
                  src={starter.coverUrl}
                  alt=""
                  width={40}
                  height={40}
                  decoding="async"
                />
                <span className="om-sa-prompt-starter-copy">
                  <strong className="om-sa-prompt-starter-title">{starter.label}</strong>
                  <span className="om-sa-prompt-starter-hint">{starter.hint}</span>
                </span>
                {index === 0 && !starterHandDismissed && (
                  <span className="om-sa-starter-guide-hand" aria-hidden="true">
                    <img src={guideHandUrl} alt="" />
                  </span>
                )}
              </Button>
            ))}
          </div>
        )}
      </div>, composerHost)}
    </section>
  );
}
