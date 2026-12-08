import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Component, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Modality } from '../../../shared/gateway';
import type { ScenarioId } from '../../../shared/scenarios';
import {
  creativeStudios,
  type CreativeStudio,
  type ExploreCommunity,
  type MediaStudio,
  type TechniqueStudio,
} from '../../../shared/studio-catalog';
import type { SuperAgentChatSummary, SuperAgentExternalTaskSummary } from '../../../shared/super-agent';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import { brand } from '../../../packages/design-system/index.js';
import { Menu, MenuItem, MenuSeparator } from '../components/ui/Menu';
import { Skeleton } from '../components/ui/Skeleton';
import { Tooltip } from '../components/ui/Tooltip';
import { ensureActiveLocaleNamespaces, useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { preloadWorkspacePage } from '../router/lazyPages';
import { prefetchStudioTarget } from '../router/routePrefetch';
import { useOptionalAgentTasks } from '../super-agent/AgentTasksContext';
import {
  ConversationRowContent,
  conversationTaskTooltip,
  ExternalTaskRowContent,
  externalTaskTooltip,
} from '../super-agent/ConversationSidebar';
import { getDesktopBridge, useDesktopChrome } from '../utils/platformHost';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { ApplicationAccountMenu } from './ApplicationChrome';
import { CommunityLink } from './CommunityLink';
import {
  mediaLabels,
  sceneDestination,
  scenesForStudio,
  studioIconTone,
  type StudioDestination,
} from './studioDestinations';
import { destinationTarget, reportCreativeClick, type CreativePage } from './exploreTracking';
import { GitHubLink } from './GitHubLink';
import { McpClientAvatar } from './McpClientAvatar';
import { mcpClients, supportsLocalConnection, type McpClient } from './mcpClients';
import { PricingEntry } from './PricingEntry';
import type { SoundTabId } from './soundTabs';
import { SuperAgentNavMenu } from './SuperAgentNavMenu';
import { useMediaCatalog } from './useMediaCatalog';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import type { DesignSceneTarget, SettingsSection, SuperAgentRouteMode } from './workspacePageRouting';
import { WorkspaceSearchTrigger } from './WorkspaceSearchTrigger';
import './appSidebar.css';

type SidebarFlyoutId = 'agent' | 'image' | 'video' | 'audio' | 'studios' | 'mcp';

function cachedMenuLoader<T>(importer: () => Promise<{ default: T }>) {
  let pending: Promise<{ default: T }> | null = null;
  return () => {
    if (!pending) {
      pending = importer().catch(error => {
        pending = null;
        throw error;
      });
    }
    return pending;
  };
}

const loadImageMegaMenu = cachedMenuLoader(() => import('./ImageMegaMenu').then(module => ({ default: module.ImageMegaMenu })));
const loadVideoMegaMenu = cachedMenuLoader(() => import('./VideoMegaMenu').then(module => ({ default: module.VideoMegaMenu })));
const loadAudioNavMenuModule = cachedMenuLoader(() => import('./AudioNavMenu').then(module => ({ default: module.AudioNavMenu })));
const loadAudioNavMenu = () => {
  // Keep locale hydration outside the cached JS module promise so transient
  // network failures can retry on subsequent hovers or opens.
  const localePromise = ensureActiveLocaleNamespaces(['assets']).catch(() => {});
  return Promise.all([loadAudioNavMenuModule(), localePromise]).then(([module]) => module);
};
const LazyImageMegaMenu = lazyWithChunkReload(loadImageMegaMenu);
const LazyVideoMegaMenu = lazyWithChunkReload(loadVideoMegaMenu);
const LazyAudioNavMenu = lazyWithChunkReload(loadAudioNavMenu);

class FlyoutErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

function FlyoutReadyFocus({
  hostRef,
  keyboardRef,
}: {
  hostRef: RefObject<HTMLDivElement | null>;
  keyboardRef: RefObject<boolean>;
}) {
  useEffect(() => {
    if (!keyboardRef.current) return;
    const host = hostRef.current;
    if (!host) return;
    // Move focus to the first interactive item once a lazy flyout resolves if
    // initial keyboard open landed on the empty dialog wrapper.
    const active = document.activeElement;
    if (active && host.contains(active) && active.getAttribute('role') !== 'dialog') return;
    const focusable = host.querySelector<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusable?.focus();
  }, [hostRef, keyboardRef]);
  return null;
}

function preloadSidebarFlyoutMenu(id: SidebarFlyoutId): void {
  if (id === 'image') void loadImageMegaMenu().catch(() => {});
  else if (id === 'video') void loadVideoMegaMenu().catch(() => {});
  else if (id === 'audio') void loadAudioNavMenu().catch(() => {});
}

/** Preload lazy sidebar flyout menus (used by tests alongside `preloadAllWorkspaceSurfaces`). */
export function preloadSidebarFlyoutMenus(): Promise<unknown[]> {
  return Promise.all([loadImageMegaMenu(), loadVideoMegaMenu(), loadAudioNavMenu()]);
}

const FLYOUT_GUTTER_PX = 8;
const FLYOUT_OPEN_DELAY_MS = 75;
const FLYOUT_CLOSE_DELAY_MS = 150;
const FLYOUT_MIN_HEIGHT_PX = 416;

const STUDIOS_EXPANDED_STORAGE_KEY = 'openmotion.app-sidebar.studios-expanded';

/** Same studios, same order as the cloud sidebar. Design Studio and OpenAds stay routable but are not listed yet. */
const SIDEBAR_STUDIO_ORDER: readonly string[] = [
  'game',
  'motion',
  'cinema',
  'shorts',
  'marketing',
  'explainer',
];

function readStudiosExpanded(): boolean {
  try {
    const raw = localStorage.getItem(STUDIOS_EXPANDED_STORAGE_KEY);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch { /* Ignore unavailable storage. */ }
  return false;
}

function saveStudiosExpanded(expanded: boolean) {
  try {
    localStorage.setItem(STUDIOS_EXPANDED_STORAGE_KEY, expanded ? '1' : '0');
  } catch { /* Ignore unavailable storage. */ }
}

const SidebarTasksSection = memo(function SidebarTasksSection({
  conversations,
  externalTasks,
  loading,
  activeTaskId,
  activeGameId,
  onSelectChat,
  onSelectExternalGame,
  onNewTask,
  onNotify,
  onPointerEnter,
  renameTask,
  togglePinTask,
  removeTask,
  dismissExternalTask,
  prefetchTask,
  taskResultRead,
}: {
  conversations: SuperAgentChatSummary[];
  externalTasks: SuperAgentExternalTaskSummary[];
  loading: boolean;
  activeTaskId: string | null;
  activeGameId: string | null;
  onSelectChat: (chatId: string) => void;
  onSelectExternalGame?: (gameId: string) => void;
  onNewTask: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onPointerEnter: () => void;
  renameTask?: (id: string, title: string) => Promise<unknown>;
  togglePinTask?: (id: string, pinned: boolean) => Promise<unknown>;
  removeTask?: (id: string) => Promise<void>;
  dismissExternalTask?: (studio: 'game', projectId: string) => Promise<void>;
  prefetchTask?: (id: string) => void;
  taskResultRead?: (item: SuperAgentChatSummary) => boolean;
}) {
  const { t } = useI18n();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const cancelRenameRef = useRef(false);

  const commitRename = async (id: string) => {
    const next = draftTitle.trim();
    setEditingId(null);
    if (!next || !renameTask) return;
    try {
      await renameTask(id, next);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not rename conversation'), 'error');
    }
  };

  const handleTogglePin = async (id: string, pinned: boolean) => {
    if (!togglePinTask) return;
    try {
      await togglePinTask(id, pinned);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not update conversation'), 'error');
    }
  };

  const handleDeleteTask = async (id: string) => {
    if (!removeTask) return;
    try {
      await removeTask(id);
      if (activeTaskId === id) {
        onNewTask();
      }
      onNotify?.(t('Conversation deleted'), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not delete conversation'), 'error');
    }
  };

  const handleDismissExternal = async (item: SuperAgentExternalTaskSummary) => {
    if (!dismissExternalTask) return;
    try {
      await dismissExternalTask(item.studio, item.projectId);
      onNotify?.(t('Hidden from Tasks. Still available in Library.'), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not hide external game'), 'error');
    }
  };

  const { pinned, recentEntries } = useMemo(() => {
    const pinnedChats = conversations.filter(item => item.pinned);
    const mergedRecent = [
      ...conversations.filter(item => !item.pinned).map(chat => ({ kind: 'chat' as const, updatedAt: chat.updatedAt, chat })),
      ...externalTasks.map(task => ({ kind: 'external' as const, updatedAt: task.updatedAt, task })),
    ].sort((a, b) => b.updatedAt - a.updatedAt);
    return { pinned: pinnedChats, recentEntries: mergedRecent };
  }, [conversations, externalTasks]);

  const renderExternalRow = (item: SuperAgentExternalTaskSummary) => {
    const isActive = item.studio === 'game' && item.projectId === activeGameId;
    const tip = externalTaskTooltip(item, t);
    return (
      <div key={item.id} className="om-sa-chat-row" data-external="true" data-active={isActive || undefined}>
        <Tooltip label={tip.label} description={tip.description} side="right" delay={220}>
          <Button
            variant="plain"
            type="button"
            className="om-sa-chat-row-btn"
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelectExternalGame?.(item.projectId)}
          >
            <ExternalTaskRowContent item={item} />
          </Button>
        </Tooltip>
        {dismissExternalTask && (
          <Menu
            modal={false}
            side="bottom"
            align="end"
            aria-label={t('External game actions')}
            className="om-selection-panel om-menu-panel"
            trigger={
              <IconButton
                variant="plain"
                size="sm"
                className="om-sa-chat-more"
                aria-label={t('External game actions')}
                icon={<RemixIcon name="more-2-line" size={14} />}
              />
            }
          >
            <MenuItem onClick={() => onSelectExternalGame?.(item.projectId)}>
              <span className="om-menu-label">
                <RemixIcon name="gamepad-line" size={15} />
                {t('Open preview')}
              </span>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => void handleDismissExternal(item)}>
              <span className="om-menu-label">
                <RemixIcon name="eye-off-line" size={15} />
                {t('Hide from Tasks')}
              </span>
            </MenuItem>
          </Menu>
        )}
      </div>
    );
  };

  const renderTaskRow = (item: SuperAgentChatSummary) => {
    const isActive = item.id === activeTaskId;
    const isEditing = editingId === item.id;

    if (isEditing) {
      return (
        <form
          key={item.id}
          className="om-sa-chat-rename"
          onSubmit={event => {
            event.preventDefault();
            void commitRename(item.id);
          }}
        >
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
              if (editingId === item.id) void commitRename(item.id);
            }}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancelRenameRef.current = true;
                setEditingId(null);
              }
            }}
          />
        </form>
      );
    }

    const tip = conversationTaskTooltip(item, t);
    return (
      <div key={item.id} className="om-sa-chat-row" data-active={isActive || undefined}>
        <Tooltip label={tip.label} description={tip.description} side="right" delay={220}>
          <Button
            variant="plain"
            type="button"
            className="om-sa-chat-row-btn"
            aria-current={isActive ? 'page' : undefined}
            onPointerEnter={() => prefetchTask?.(item.id)}
            onFocus={() => prefetchTask?.(item.id)}
            onClick={() => onSelectChat(item.id)}
          >
            <ConversationRowContent
              item={item}
              resultRead={taskResultRead ? taskResultRead(item) : true}
            />
          </Button>
        </Tooltip>
        <Menu
          modal={false}
          side="bottom"
          align="end"
          aria-label={t('Conversation actions')}
          className="om-selection-panel om-menu-panel"
          trigger={
            <IconButton
              variant="plain"
              size="sm"
              className="om-sa-chat-more"
              aria-label={t('Conversation actions')}
              icon={<RemixIcon name="more-2-line" size={14} />}
            />
          }
        >
          <MenuItem onClick={() => void handleTogglePin(item.id, !item.pinned)}>
            <span className="om-menu-label">
              <RemixIcon name={item.pinned ? 'poker-diamonds-fill' : 'poker-diamonds-line'} size={15} />
              {t(item.pinned ? 'Unpin conversation' : 'Pin conversation')}
            </span>
          </MenuItem>
          <MenuItem
            onClick={() => {
              setDraftTitle(item.title);
              setEditingId(item.id);
            }}
          >
            <span className="om-menu-label">
              <RemixIcon name="edit-line" size={15} />
              {t('Rename')}
            </span>
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={() => void handleDeleteTask(item.id)}>
            <span className="om-menu-label om-sa-danger-label">
              <RemixIcon name="delete-bin-line" size={15} />
              {t('Delete conversation')}
            </span>
          </MenuItem>
        </Menu>
      </div>
    );
  };

  return (
    <div className="om-app-sidebar-tasks" aria-busy={loading} onPointerEnter={onPointerEnter}>
      {pinned.length > 0 && (
        <section className="om-sa-chat-group" aria-label={t('Pinned', undefined, 'sidebar')}>
          <h2 className="om-sa-chat-group-title">{t('Pinned', undefined, 'sidebar')}</h2>
          {pinned.map(renderTaskRow)}
        </section>
      )}

      <section className="om-sa-chat-group" aria-label={t('Tasks')}>
        <h2 className="om-sa-chat-group-title">{t('Tasks')}</h2>
        {loading && !conversations.length && !externalTasks.length ? (
          <div className="om-sa-chat-skeletons" aria-hidden="true">
            {['76%', '62%', '84%', '54%', '70%', '66%'].map((width, index) => (
              <div key={index} className="om-sa-chat-skeleton-row">
                <Skeleton className="om-sa-chat-skeleton-icon" />
                <Skeleton className="om-sa-chat-skeleton-label" style={{ width }} />
              </div>
            ))}
          </div>
        ) : !conversations.length && !externalTasks.length ? (
          <p className="om-sa-chat-empty">
            {t('Start a new conversation to create sites, games, films, or media.')}
          </p>
        ) : (
          recentEntries.map(entry => (entry.kind === 'chat' ? renderTaskRow(entry.chat) : renderExternalRow(entry.task)))
        )}
      </section>
    </div>
  );
});

export type AppNavigationProps = {
  currentPage: 'explore' | 'mcp' | 'agent' | null;
  activeChatId: string | null;
  activeGameId?: string | null;
  destination: StudioDestination | null;
  soundTab?: SoundTabId | null;
  specialty: TechniqueStudio | null;
  motionActive: boolean;
  designActive?: boolean;
  cinemaActive?: boolean;
  scenarioActive?: ScenarioId | 'hub' | null;
  settings: SettingsSection | null;
  trackingPage: CreativePage;
  onNewTask: () => void;
  onOpenAgentStart?: (mode: SuperAgentRouteMode | null) => void;
  onSelectChat: (chatId: string) => void;
  onOpenPage: (page: 'explore' | 'mcp' | 'agent', client?: McpClient) => void;
  onNavigate: (destination: StudioDestination | null) => void;
  onNavigateSound?: (destination: StudioDestination, soundTab?: SoundTabId | null) => void;
  onChooseStudio: (studio: CreativeStudio, kind?: Modality) => void;
  onOpenScenario?: (id: ScenarioId, runId?: string) => void;
  onOpenScenarioHub?: () => void;
  openSettings: (section: SettingsSection) => void;
  openAsset: (assetId: string, version: string) => void;
  onCommunity: (community: ExploreCommunity) => void;
  onSkill: (id: string) => void;
  onOpenDesignScene?: (scene: DesignSceneTarget) => void;
  onOpenDesignProject?: (id: string, scenario?: DesignSceneTarget) => void;
  onOpenMotionProject?: (id: string) => void;
  onOpenGame?: (gameId: string) => void;
  onOpenBrandKit?: (kitId?: string | null) => void;
  onOpenMcp?: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
};

export function DesktopWindowControls({ floating = false }: { floating?: boolean } = {}) {
  const { t } = useI18n();
  const desktopChrome = useDesktopChrome();
  const desktopBridge = getDesktopBridge();
  const showCustomControls = Boolean(desktopChrome?.customWindowControls && desktopBridge);
  const needsTitlebarStrip = floating && Boolean(desktopChrome && (showCustomControls || desktopChrome.insetRight > 0));
  if (!showCustomControls && !needsTitlebarStrip) return null;

  const controls = showCustomControls && desktopBridge ? (
    <div className="om-desktop-window-controls" role="group" aria-label={t('Window controls')}>
      <IconButton
        variant="plain"
        type="button"
        className="om-nav-item"
        aria-label={t('Minimize window')}
        onClick={() => void desktopBridge.windowMinimize()}
        icon={<RemixIcon name="subtract-line" size={14} />}
      />
      <IconButton
        variant="plain"
        type="button"
        className="om-nav-item"
        aria-label={t(desktopChrome!.maximized ? 'Restore window' : 'Maximize window')}
        onClick={() => void desktopBridge.windowToggleMaximize()}
        icon={<RemixIcon name="checkbox-blank-line" size={12} />}
      />
      <IconButton
        variant="plain"
        type="button"
        className="om-nav-item om-desktop-window-close"
        aria-label={t('Close window')}
        onClick={() => void desktopBridge.windowClose()}
        icon={<RemixIcon name="close-line" size={14} />}
      />
    </div>
  ) : null;

  return floating ? (
    <div className="om-app-floating-window-controls" data-desktop-titlebar-strip="true">
      {controls}
    </div>
  ) : controls;
}

export type ActiveStudioContext = 'game' | 'motion' | 'design' | null;

let rememberedStudioContext: ActiveStudioContext = null;
const studioContextListeners = new Set<() => void>();

function setRememberedStudioContext(next: ActiveStudioContext) {
  if (rememberedStudioContext === next) return;
  rememberedStudioContext = next;
  for (const listener of studioContextListeners) listener();
}

function subscribeRememberedStudioContext(listener: () => void) {
  studioContextListeners.add(listener);
  return () => { studioContextListeners.delete(listener); };
}

function getRememberedStudioContext() {
  return rememberedStudioContext;
}

/**
 * Resolves which primary vertical studio owns the current view or active task,
 * so both the persistent top bar highlight and the left rail's "New task" action
 * stay anchored to the user's current studio context.
 */
export function resolveActiveStudioContext({
  specialty,
  motionActive,
  designActive,
  activeChatIntent,
}: {
  specialty?: { id: string } | null;
  motionActive?: boolean;
  designActive?: boolean;
  activeChatIntent?: string | null;
}): ActiveStudioContext {
  if (specialty?.id === 'game') return 'game';
  if (motionActive) return 'motion';
  if (designActive) return 'design';
  if (activeChatIntent === 'game') return 'game';
  if (activeChatIntent === 'design' || activeChatIntent === 'website' || activeChatIntent === 'slides') return 'design';
  if (activeChatIntent === 'video') return 'motion';
  return null;
}

/**
 * Keeps the user's active vertical studio context sticky across workspace utility views
 * like Library (`库`) and Settings, and clears it when explicitly navigating to Explore,
 * MCP, media tools, or general Agent.
 */
export function useEffectiveStudioContext({
  currentPage,
  activeChatId,
  specialty,
  motionActive,
  designActive,
  cinemaActive,
  scenarioActive,
  destination,
  soundTab,
  activeChatIntent,
}: {
  currentPage: 'explore' | 'mcp' | 'agent' | null;
  activeChatId?: string | null;
  specialty?: { id: string } | null;
  motionActive?: boolean;
  designActive?: boolean;
  cinemaActive?: boolean;
  scenarioActive?: ScenarioId | 'hub' | null;
  destination?: StudioDestination | null;
  soundTab?: SoundTabId | null;
  activeChatIntent?: string | null;
}): ActiveStudioContext {
  const remembered = useSyncExternalStore(
    subscribeRememberedStudioContext,
    getRememberedStudioContext,
    () => null,
  );
  const direct = resolveActiveStudioContext({
    specialty,
    motionActive,
    designActive,
    activeChatIntent,
  });
  const onExplicitNonStudio =
    currentPage === 'explore'
    || currentPage === 'mcp'
    || Boolean(cinemaActive)
    || Boolean(scenarioActive)
    || Boolean(specialty && specialty.id !== 'game')
    || Boolean(soundTab)
    || Boolean(destination)
    || (currentPage === 'agent' && !activeChatId && !designActive)
    || (currentPage === 'agent' && Boolean(activeChatId) && Boolean(activeChatIntent) && !direct);

  useEffect(() => {
    if (direct) setRememberedStudioContext(direct);
    else if (onExplicitNonStudio) setRememberedStudioContext(null);
  }, [direct, onExplicitNonStudio]);

  if (direct) return direct;
  if (onExplicitNonStudio) return null;
  return remembered;
}

export function AppSidebar({
  currentPage,
  activeChatId,
  activeGameId = null,
  destination,
  soundTab,
  specialty,
  motionActive,
  designActive,
  cinemaActive,
  scenarioActive,
  settings,
  trackingPage,
  onNewTask,
  onOpenAgentStart,
  onSelectChat,
  onOpenPage,
  onNavigate,
  onNavigateSound,
  onChooseStudio,
  onOpenScenario,
  onOpenScenarioHub,
  openSettings,
  openAsset,
  onCommunity,
  onSkill,
  onOpenDesignScene,
  onOpenDesignProject,
  onOpenMotionProject,
  onOpenGame,
  onOpenBrandKit,
  onOpenMcp,
  onNotify,
  onCollapse,
  onAfterNavigate,
  onPricingCheckout,
  inDrawer = false,
  workspaceOnly = false,
}: AppNavigationProps & {
  onCollapse: () => void;
  onAfterNavigate?: () => void;
  onPricingCheckout?: (entryId: string) => void;
  inDrawer?: boolean;
  workspaceOnly?: boolean;
}) {
  const { t } = useI18n();
  const { openAssets, assetsOpen } = useWorkspaceChrome();
  const agentTasks = useOptionalAgentTasks();

  const [studiosExpanded, setStudiosExpanded] = useState(readStudiosExpanded);
  const [openFlyout, setOpenFlyout] = useState<SidebarFlyoutId | null>(null);
  const openFlyoutRef = useRef<SidebarFlyoutId | null>(null);
  openFlyoutRef.current = openFlyout;
  const [flyoutCoords, setFlyoutCoords] = useState<{
    left: number;
    top: number;
    maxWidth: number;
    maxHeight: number;
  } | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const activeAnchorRef = useRef<HTMLElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const catalog = useMediaCatalog(
    openFlyout === 'image' || openFlyout === 'video' || openFlyout === 'audio',
    openFlyout === 'image' || openFlyout === 'video',
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const openedByKeyboardRef = useRef(false);
  const [scrolling, setScrolling] = useState(false);
  const [fadeBottom, setFadeBottom] = useState(false);

  const clearFlyoutTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const computeFlyoutCoords = useCallback((anchorEl?: HTMLElement | null) => {
    const sidebarEl = sidebarRef.current;
    if (!sidebarEl || sidebarEl.closest('[aria-hidden="true"]')) return null;
    const sidebarRect = sidebarEl.getBoundingClientRect();
    const left = Math.round(sidebarRect.right) || 240;
    const baseTop = Math.round(sidebarRect.top) + (workspaceOnly && !inDrawer ? 12 : 48);
    const rowBottom = anchorEl ? Math.round(anchorEl.getBoundingClientRect().bottom) : baseTop;
    const maxTop = Math.max(baseTop, window.innerHeight - FLYOUT_MIN_HEIGHT_PX - 12);
    const top = rowBottom > baseTop + FLYOUT_MIN_HEIGHT_PX
      ? Math.min(Math.max(baseTop, rowBottom - FLYOUT_MIN_HEIGHT_PX + 24), maxTop)
      : baseTop;
    return {
      left,
      top,
      maxWidth: Math.max(280, window.innerWidth - left - FLYOUT_GUTTER_PX - 12),
      maxHeight: Math.max(240, window.innerHeight - top - 12),
    };
  }, [workspaceOnly, inDrawer]);

  const closeFlyoutNow = useCallback(() => {
    clearFlyoutTimers();
    activeAnchorRef.current = null;
    activeTriggerRef.current = null;
    openedByKeyboardRef.current = false;
    setOpenFlyout(null);
  }, [clearFlyoutTimers]);

  const openFlyoutNow = useCallback((id: SidebarFlyoutId, anchorEl?: HTMLElement | null) => {
    if (inDrawer) return;
    if (id !== 'studios') prefetchStudioTarget(id);
    activeAnchorRef.current = anchorEl ?? null;
    const coords = computeFlyoutCoords(anchorEl);
    if (coords) setFlyoutCoords(coords);
    setOpenFlyout(id);
  }, [inDrawer, computeFlyoutCoords]);

  const scheduleOpenFlyout = useCallback((id: SidebarFlyoutId, anchorEl?: HTMLElement | null) => {
    if (inDrawer) return;
    clearFlyoutTimers();
    if (openFlyoutRef.current === id) return;
    activeTriggerRef.current = null;
    openedByKeyboardRef.current = false;
    if (id !== 'studios') prefetchStudioTarget(id);
    preloadSidebarFlyoutMenu(id);
    if (openFlyoutRef.current !== null) {
      // Instant switch while a flyout is already open — zero flicker, zero unmount/remount stutter.
      openFlyoutNow(id, anchorEl);
      return;
    }
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      openFlyoutNow(id, anchorEl);
    }, FLYOUT_OPEN_DELAY_MS);
  }, [inDrawer, clearFlyoutTimers, openFlyoutNow]);

  const scheduleCloseFlyout = useCallback((delay = FLYOUT_CLOSE_DELAY_MS) => {
    clearFlyoutTimers();
    if (openFlyoutRef.current === null) return;
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      activeAnchorRef.current = null;
      activeTriggerRef.current = null;
      openedByKeyboardRef.current = false;
      setOpenFlyout(null);
    }, delay);
  }, [clearFlyoutTimers]);

  const toggleFlyoutClick = useCallback((
    id: SidebarFlyoutId,
    anchorEl?: HTMLElement | null,
    triggerEl?: HTMLButtonElement | null,
    viaKeyboard = false,
  ) => {
    clearFlyoutTimers();
    if (openFlyoutRef.current === id) {
      activeAnchorRef.current = null;
      openedByKeyboardRef.current = false;
      setOpenFlyout(null);
      return;
    }
    activeTriggerRef.current = triggerEl ?? null;
    openedByKeyboardRef.current = viaKeyboard;
    preloadSidebarFlyoutMenu(id);
    openFlyoutNow(id, anchorEl);
  }, [clearFlyoutTimers, openFlyoutNow]);

  const conversations = agentTasks?.conversations ?? [];
  const externalTasks = agentTasks?.externalTasks ?? [];
  const tasksLoading = agentTasks?.loading ?? false;
  const activeExternalMirrorId = activeGameId && externalTasks.some(item => item.projectId === activeGameId)
    ? activeGameId
    : null;
  const activeChatIntent = currentPage === 'agent' && activeChatId
    ? conversations.find(item => item.id === activeChatId)?.intent ?? null
    : null;
  const activeStudioContext = useEffectiveStudioContext({
    currentPage,
    activeChatId,
    specialty,
    motionActive,
    designActive,
    cinemaActive,
    scenarioActive,
    destination,
    soundTab,
    activeChatIntent,
  });

  const syncScrollFade = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const hasMore = el.scrollHeight - el.clientHeight - el.scrollTop > 4;
    setFadeBottom(prev => (prev === hasMore ? prev : hasMore));
  }, []);

  const handleScroll = useCallback(() => {
    syncScrollFade();
    closeFlyoutNow();
    setScrolling(true);
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null;
      setScrolling(false);
    }, 750);
  }, [syncScrollFade, closeFlyoutNow]);

  useEffect(() => {
    syncScrollFade();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncScrollFade);
    observer.observe(el);
    return () => observer.disconnect();
  }, [conversations.length, externalTasks.length, studiosExpanded, tasksLoading, syncScrollFade]);

  useEffect(() => () => {
    clearFlyoutTimers();
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
  }, [clearFlyoutTimers]);

  useEffect(() => {
    if (!openFlyout) return;
    if (openedByKeyboardRef.current) {
      const host = flyoutRef.current;
      const focusable = host?.querySelector<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? host?.querySelector<HTMLElement>('[role="dialog"]');
      focusable?.focus();
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const trigger = activeTriggerRef.current;
        const shouldRestore = openedByKeyboardRef.current || Boolean(flyoutRef.current?.contains(document.activeElement));
        closeFlyoutNow();
        if (shouldRestore) trigger?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (sidebarRef.current?.contains(target) || flyoutRef.current?.contains(target)) return;
      closeFlyoutNow();
    };
    const onResize = () => {
      const coords = computeFlyoutCoords(activeAnchorRef.current);
      if (coords) setFlyoutCoords(coords);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [openFlyout, closeFlyoutNow, computeFlyoutCoords]);

  const toggleStudios = () => {
    closeFlyoutNow();
    setStudiosExpanded(prev => {
      const next = !prev;
      saveStudiosExpanded(next);
      return next;
    });
  };

  const navigateAndClose = (action: () => void) => {
    closeFlyoutNow();
    action();
    onAfterNavigate?.();
  };

  const mediaStudios = creativeStudios.filter((studio): studio is MediaStudio => studio.surface === 'media');
  const threeDStudio = creativeStudios.find(studio => studio.id === '3d');
  const orderedStudios = SIDEBAR_STUDIO_ORDER
    .map(id => creativeStudios.find(studio => studio.id === id))
    .filter((studio): studio is CreativeStudio => Boolean(studio));

  const activateModality = (kind: Modality) => {
    const studio = mediaStudios.find(item => item.primaryModality === kind);
    if (!studio) return;
    reportCreativeClick(trackingPage, 'creative_nav', 'nav_media', { navTarget: kind, inOverflow: false });
    navigateAndClose(() => {
      if (kind === 'audio') {
        onChooseStudio(studio, kind);
        return;
      }
      const scenes = scenesForStudio(studio);
      const sameModality = destination?.studio.id === studio.id && destination.scene.modality === kind;
      const scene = sameModality ? destination.scene : scenes.find(item => item.modality === kind) ?? scenes[0];
      const model = sameModality ? destination.model : null;
      onNavigate(sceneDestination(scene, null, model));
    });
  };

  const isModalityActive = (kind: Modality) => {
    if (kind === 'audio') {
      return destination?.scene.modality === 'audio';
    }
    const studio = mediaStudios.find(item => item.primaryModality === kind);
    return Boolean(studio && destination?.landing && destination.studio.id === studio.id);
  };

  const isStudioActive = (studio: CreativeStudio) => {
    if (studio.surface === 'editor') return motionActive;
    if (studio.id === 'design' && designActive) return true;
    if (studio.id === 'cinema' && cinemaActive) return true;
    if (studio.id === 'ads' && Boolean(scenarioActive)) return true;
    if (studio.id === 'game' && activeExternalMirrorId) return false;
    return (studio.id === destination?.studio.id && !destination?.landing && !destination?.mediaTab) || studio.id === specialty?.id;
  };

  const onStudioHome = workspaceOnly && !activeChatId && !activeGameId && !settings && !assetsOpen && (
    specialty?.id === 'game' || Boolean(motionActive) || Boolean(designActive)
  );
  const isNewTaskActive = (currentPage === 'agent' && !activeChatId && !settings && !assetsOpen && !designActive) || onStudioHome;
  const workspaceTitle = (() => {
    if (activeStudioContext === 'game') return t('Game Studio');
    if (activeStudioContext === 'motion') return t('Motion Studio');
    if (activeStudioContext === 'design') return t('Design Studio');
    if (cinemaActive) return t('Cinema Studio');
    if (scenarioActive) return t('Workflows');
    if (specialty) return t(specialty.title);
    if (destination?.scene.modality === 'image') return t('Image');
    if (destination?.scene.modality === 'video') return t('Video');
    if (Boolean(soundTab) || destination?.scene.modality === 'audio') return t('Audio');
    if (assetsOpen || settings === 'brand-kit') return t('Library');
    if (settings) return t('Settings');
    return t('Workspace');
  })();
  const openContextNewTask = () => {
    if (workspaceOnly && activeStudioContext) {
      const targetStudio = creativeStudios.find(entry => entry.id === activeStudioContext);
      if (targetStudio) {
        onChooseStudio(targetStudio);
        return;
      }
    }
    onNewTask();
  };

  const taskActionsRef = useRef({ onSelectChat, onOpenGame, openContextNewTask, onNotify, onAfterNavigate, closeFlyoutNow });
  taskActionsRef.current = { onSelectChat, onOpenGame, openContextNewTask, onNotify, onAfterNavigate, closeFlyoutNow };
  const handleSelectTask = useCallback((chatId: string) => {
    const actions = taskActionsRef.current;
    actions.closeFlyoutNow();
    actions.onSelectChat(chatId);
    actions.onAfterNavigate?.();
  }, []);
  const handleSelectExternalGame = useCallback((gameId: string) => {
    const actions = taskActionsRef.current;
    actions.closeFlyoutNow();
    actions.onOpenGame?.(gameId);
    actions.onAfterNavigate?.();
  }, []);
  const handleNewTaskFromList = useCallback(() => {
    taskActionsRef.current.openContextNewTask();
  }, []);
  const handleNotifyFromList = useCallback((message: string, tone?: 'info' | 'error') => {
    taskActionsRef.current.onNotify?.(message, tone);
  }, []);
  const handleTasksPointerEnter = useCallback(() => {
    scheduleCloseFlyout(70);
  }, [scheduleCloseFlyout]);

  const modalityIcons: Record<Modality, string> = {
    image: 'image-line',
    video: 'film-line',
    audio: 'voiceprint-line',
  };

  const renderFlyoutContent = (id: SidebarFlyoutId) => {
    if (id === 'agent') {
      return (
        <SuperAgentNavMenu
          title={t('New task')}
          onSelect={mode => navigateAndClose(() => (onOpenAgentStart ? onOpenAgentStart(mode) : onNewTask()))}
        />
      );
    }
    if (id === 'image' || id === 'video') {
      const selectScene = (next: StudioDestination) => {
        reportCreativeClick(trackingPage, 'creative_nav', 'select_scene', { navTarget: id, inOverflow: false, ...destinationTarget(next) });
        navigateAndClose(() => onNavigate(next));
      };
      return (
        <FlyoutErrorBoundary key={id}>
          <Suspense fallback={null}>
            {id === 'image'
              ? <LazyImageMegaMenu catalog={catalog.catalog} destination={destination} onNavigate={selectScene} />
              : <LazyVideoMegaMenu catalog={catalog.catalog} destination={destination} onNavigate={selectScene} />}
            <FlyoutReadyFocus hostRef={flyoutRef} keyboardRef={openedByKeyboardRef} />
          </Suspense>
        </FlyoutErrorBoundary>
      );
    }
    if (id === 'audio') {
      return (
        <FlyoutErrorBoundary key="audio">
          <Suspense fallback={null}>
            <LazyAudioNavMenu
              destination={destination}
              activeSoundTab={soundTab}
              catalog={catalog.catalog}
              failed={catalog.failed}
              onSelect={(next, nextSoundTab, source) => {
                reportCreativeClick(trackingPage, 'creative_nav', source === 'model' ? 'select_model' : 'select_scene', {
                  navTarget: 'audio',
                  inOverflow: false,
                  ...destinationTarget(next),
                });
                navigateAndClose(() => (onNavigateSound ? onNavigateSound(next, nextSoundTab) : onNavigate(next)));
              }}
            />
            <FlyoutReadyFocus hostRef={flyoutRef} keyboardRef={openedByKeyboardRef} />
          </Suspense>
        </FlyoutErrorBoundary>
      );
    }
    if (id === 'studios') {
      return (
        <div className="om-sidebar-studios-panel">
          <h2>{t('Studios')}</h2>
          <div className="om-sidebar-studios-grid">
            {orderedStudios.map(studio => {
              const active = isStudioActive(studio);
              const badge = 'navBadge' in studio && studio.navBadge !== 'Coming soon' ? studio.navBadge : undefined;
              const preloadTarget = studio.surface === 'techniques' ? 'skills' : studio.id;
              return (
                <div key={studio.id} className="om-sidebar-studios-entry">
                  <Button
                    variant="plain"
                    type="button"
                    className="om-nav-item om-sidebar-studio-card"
                    aria-current={active ? 'page' : undefined}
                    onPointerEnter={() => prefetchStudioTarget(preloadTarget)}
                    onFocus={() => prefetchStudioTarget(preloadTarget)}
                    onClick={() => {
                      reportCreativeClick(trackingPage, 'creative_nav', 'nav_studio', { navTarget: studio.id, studio: studio.id, inOverflow: false });
                      navigateAndClose(() => onChooseStudio(studio));
                    }}
                  >
                    <span className="om-studio-heading-icon" data-tone={studioIconTone(studio)} aria-hidden="true">
                      <RemixIcon name={studio.icon} size={16} />
                    </span>
                    <span className="om-sidebar-studio-name">{t(studio.title)}</span>
                    {badge && (
                      <span className="om-badge om-app-sidebar-badge" data-nav-badge={badge} lang="en">
                        {badge}
                      </span>
                    )}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      );
    }
    if (id === 'mcp') {
      return (
        <>
          <h2 lang="en">Generate with Open Design MCP</h2>
          <div className="om-mcp-client-grid">
            {mcpClients.filter(supportsLocalConnection).map(client => (
              <Button
                variant="plain"
                className="om-nav-item"
                key={client.id}
                onClick={() => {
                  reportCreativeClick(trackingPage, 'creative_nav', 'select_client', { navTarget: 'mcp', inOverflow: false, client: client.id });
                  navigateAndClose(() => onOpenPage('mcp', client.id));
                }}
              >
                <McpClientAvatar client={client} />
                <span>{t(client.name)}</span>
              </Button>
            ))}
          </div>
        </>
      );
    }
    return null;
  };

  const flyoutMeta: Record<SidebarFlyoutId, { label: string; className: string }> = {
    agent: { label: `${t('New task')} · ${t('Features')}`, className: 'om-creative-menu om-creative-mega om-creative-menu-agent' },
    image: { label: `${t(mediaLabels.image)} · ${t('Scenes')}`, className: 'om-creative-menu om-creative-mega om-creative-menu-image' },
    video: { label: `${t(mediaLabels.video)} · ${t('Scenes')}`, className: 'om-creative-menu om-creative-mega om-creative-menu-video' },
    audio: { label: `${t(mediaLabels.audio)} · ${t('Scenes')}`, className: 'om-creative-menu om-creative-mega om-creative-menu-audio' },
    studios: { label: t('Studios'), className: 'om-sidebar-studios-flyout' },
    mcp: { label: 'Generate with Open Design MCP', className: 'om-creative-client-menu' },
  };

  const flyoutPortal = !inDrawer && openFlyout && flyoutCoords && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={flyoutRef}
          className="om-sidebar-flyout-host"
          style={{
            left: flyoutCoords.left,
            top: flyoutCoords.top,
          }}
          onPointerEnter={clearFlyoutTimers}
          onPointerLeave={() => scheduleCloseFlyout()}
        >
          <div
            id={`om-sidebar-flyout-${openFlyout}`}
            role="dialog"
            tabIndex={-1}
            aria-label={flyoutMeta[openFlyout].label}
            className={`om-selection-panel om-sidebar-flyout-panel ${flyoutMeta[openFlyout].className}`}
            data-flyout-id={openFlyout}
            style={{
              maxWidth: flyoutCoords.maxWidth,
              maxHeight: flyoutCoords.maxHeight,
            }}
          >
            {renderFlyoutContent(openFlyout)}
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <aside
      ref={sidebarRef}
      className="om-app-sidebar"
      data-workspace-only={workspaceOnly || undefined}
      aria-label={t('Application navigation')}
      onPointerLeave={() => scheduleCloseFlyout()}
    >
      {!workspaceOnly ? (
        <div className="om-app-sidebar-head" onPointerEnter={() => scheduleCloseFlyout(70)}>
          <Tooltip label={brand.editorName} side="bottom">
            <Button
              variant="plain"
              type="button"
              className="om-nav-item om-app-brand"
              aria-label={brand.editorName}
              onClick={() => navigateAndClose(() => onOpenPage('explore'))}
            >
              <BrandLogo variant="editor" compact />
            </Button>
          </Tooltip>
          <div className="om-app-sidebar-head-actions">
            <WorkspaceSearchTrigger
              onSkill={onSkill}
              destination={destination}
              onLibrary={openAssets}
              onAccount={() => openSettings('account')}
              onAsset={openAsset}
              onScene={onNavigate}
              onStudio={onChooseStudio}
              onCommunity={onCommunity}
              onNewAgentChat={onNewTask}
              onAgentChat={onSelectChat}
              onOpenDesignScene={onOpenDesignScene}
              onOpenDesignProject={onOpenDesignProject}
              onOpenMotionProject={onOpenMotionProject}
              onOpenGame={onOpenGame}
              onOpenBrandKit={onOpenBrandKit}
              onOpenMcp={onOpenMcp}
              onOpenSettings={openSettings}
              onOpenScenario={id => onOpenScenario?.(id)}
              onOpenScenarioHub={onOpenScenarioHub}
              onNotify={onNotify}
            />
            <Tooltip label={t('Collapse sidebar')} side="bottom">
              <IconButton
                variant="ghost"
                type="button"
                className="motion-icon-button"
                aria-label={t('Collapse sidebar')}
                onClick={() => {
                  closeFlyoutNow();
                  onCollapse();
                }}
                icon={<RemixIcon name="side-bar-line" size={16} />}
              />
            </Tooltip>
          </div>
        </div>
      ) : (
        <div className="om-app-sidebar-head om-app-sidebar-head-workspace" onPointerEnter={() => scheduleCloseFlyout(70)}>
          <span className="om-app-sidebar-drawer-title">{workspaceTitle}</span>
          <div className="om-app-sidebar-head-actions">
            <Tooltip label={t('Collapse sidebar')} side="bottom">
              <IconButton
                variant="ghost"
                type="button"
                className="motion-icon-button"
                aria-label={t('Collapse sidebar')}
                onClick={() => {
                  closeFlyoutNow();
                  onCollapse();
                }}
                icon={<RemixIcon name="side-bar-line" size={16} />}
              />
            </Tooltip>
          </div>
        </div>
      )}

      <div className="om-app-sidebar-primary">
        {workspaceOnly ? (
          <Button
            variant="plain"
            type="button"
            className="om-app-sidebar-item om-app-sidebar-new-task"
            data-active={isNewTaskActive || undefined}
            aria-current={isNewTaskActive ? 'page' : undefined}
            onPointerEnter={() => prefetchStudioTarget(activeStudioContext === 'motion' ? 'motion' : 'agent')}
            onFocus={() => prefetchStudioTarget(activeStudioContext === 'motion' ? 'motion' : 'agent')}
            onClick={() => navigateAndClose(openContextNewTask)}
          >
            <span className="om-app-sidebar-item-icon" aria-hidden="true">
              <RemixIcon name="edit-line" size={16} />
            </span>
            <span className="om-app-sidebar-item-label">{t('New task')}</span>
          </Button>
        ) : (
          <div
            className="om-app-sidebar-split om-app-sidebar-new-task-wrap"
            data-active={isNewTaskActive || undefined}
            data-open={openFlyout === 'agent' || undefined}
            onPointerEnter={event => scheduleOpenFlyout('agent', event.currentTarget)}
          >
            <Button
              variant="plain"
              type="button"
              className="om-app-sidebar-item om-app-sidebar-new-task om-app-sidebar-split-main"
              data-active={isNewTaskActive || undefined}
              aria-current={isNewTaskActive ? 'page' : undefined}
              onPointerEnter={() => prefetchStudioTarget('agent')}
              onFocus={() => prefetchStudioTarget('agent')}
              onClick={() => navigateAndClose(onNewTask)}
            >
              <span className="om-app-sidebar-item-icon" aria-hidden="true">
                <RemixIcon name="edit-line" size={16} />
              </span>
              <span className="om-app-sidebar-item-label">{t('New task')}</span>
            </Button>
            {!inDrawer && (
              <Button
                variant="plain"
                type="button"
                className="om-app-sidebar-split-trigger"
                aria-label={`${t('New task')} · ${t('Features')}`}
                aria-expanded={openFlyout === 'agent'}
                aria-controls={openFlyout === 'agent' ? 'om-sidebar-flyout-agent' : undefined}
                onClick={event => toggleFlyoutClick('agent', event.currentTarget.parentElement, event.currentTarget, event.detail === 0)}
              >
                <RemixIcon name="arrow-right-s-line" size={14} />
              </Button>
            )}
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        className="om-app-sidebar-scroll"
        data-scrolling={scrolling || undefined}
        data-fade-bottom={fadeBottom || undefined}
        onScroll={handleScroll}
      >
        <nav className="om-app-sidebar-nav" aria-label={t('Creative studio')}>
          <div className="om-app-sidebar-section" onPointerEnter={() => scheduleCloseFlyout(70)}>
            {!workspaceOnly && (
              <Button
                variant="plain"
                type="button"
                className="om-app-sidebar-item"
                data-active={currentPage === 'explore' || undefined}
                aria-current={currentPage === 'explore' ? 'page' : undefined}
                onPointerEnter={() => {
                  preloadWorkspacePage('explore');
                  prefetchStudioTarget('explore');
                }}
                onFocus={() => {
                  preloadWorkspacePage('explore');
                  prefetchStudioTarget('explore');
                }}
                onClick={() => {
                  reportCreativeClick(trackingPage, 'creative_nav', 'nav_explore', { navTarget: 'explore', inOverflow: false });
                  navigateAndClose(() => onOpenPage('explore'));
                }}
              >
                <span className="om-app-sidebar-item-icon" aria-hidden="true">
                  <RemixIcon name="global-line" size={16} />
                </span>
                <span className="om-app-sidebar-item-label">{t('Explore')}</span>
              </Button>
            )}

            <Button
              variant="plain"
              type="button"
              className="om-app-sidebar-item"
              data-active={assetsOpen || settings === 'brand-kit' || undefined}
              aria-current={assetsOpen || settings === 'brand-kit' ? 'page' : undefined}
              onPointerEnter={() => {
                prefetchStudioTarget('assets');
                preloadWorkspacePage('brandKit');
              }}
              onFocus={() => {
                prefetchStudioTarget('assets');
                preloadWorkspacePage('brandKit');
              }}
              onClick={() => navigateAndClose(openAssets)}
            >
              <span className="om-app-sidebar-item-icon" aria-hidden="true">
                <RemixIcon name={assetsOpen || settings === 'brand-kit' ? 'folder-open-fill' : 'folder-open-line'} size={16} />
              </span>
              <span className="om-app-sidebar-item-label">{t('Library')}</span>
            </Button>
          </div>

          {!workspaceOnly && (
            <>
              <div className="om-app-sidebar-section" role="group" aria-label={t('Assets')}>
            <h2 className="om-app-sidebar-section-title">{t('Assets')}</h2>
            {(['image', 'video', 'audio'] as const).map(kind => {
              const active = isModalityActive(kind);
              const label = t(mediaLabels[kind]);
              const menuLabel = `${label} · ${t('Scenes')}`;
              const expanded = !inDrawer && openFlyout === kind;
              return (
                <div
                  key={kind}
                  className="om-app-sidebar-split"
                  data-active={active || undefined}
                  data-open={expanded || undefined}
                  onPointerEnter={event => scheduleOpenFlyout(kind, event.currentTarget)}
                >
                  <Button
                    variant="plain"
                    type="button"
                    className="om-app-sidebar-item om-app-sidebar-split-main"
                    data-active={active || undefined}
                    aria-current={active ? 'page' : undefined}
                    onPointerEnter={() => prefetchStudioTarget(kind)}
                    onFocus={() => prefetchStudioTarget(kind)}
                    onClick={() => activateModality(kind)}
                  >
                    <span className="om-app-sidebar-item-icon" aria-hidden="true">
                      <RemixIcon name={modalityIcons[kind]} size={16} />
                    </span>
                    <span className="om-app-sidebar-item-label">{label}</span>
                  </Button>
                  {!inDrawer && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-app-sidebar-split-trigger"
                      aria-label={menuLabel}
                      aria-expanded={expanded}
                      aria-controls={expanded ? `om-sidebar-flyout-${kind}` : undefined}
                      onFocus={() => preloadSidebarFlyoutMenu(kind)}
                      onClick={event => toggleFlyoutClick(kind, event.currentTarget.parentElement, event.currentTarget, event.detail === 0)}
                    >
                      <RemixIcon name="arrow-right-s-line" size={14} />
                    </Button>
                  )}
                </div>
              );
            })}

            {threeDStudio && (
              <Button
                variant="plain"
                type="button"
                className="om-app-sidebar-item"
                data-active={isStudioActive(threeDStudio) || undefined}
                aria-current={isStudioActive(threeDStudio) ? 'page' : undefined}
                onPointerEnter={() => {
                  scheduleCloseFlyout(70);
                  prefetchStudioTarget('skills');
                }}
                onFocus={() => prefetchStudioTarget('skills')}
                onClick={() => {
                  reportCreativeClick(trackingPage, 'creative_nav', 'nav_studio', { navTarget: '3d', studio: '3d', inOverflow: false });
                  navigateAndClose(() => onChooseStudio(threeDStudio));
                }}
              >
                <span className="om-app-sidebar-item-icon" aria-hidden="true">
                  <RemixIcon name="box-3-line" size={16} />
                </span>
                <span className="om-app-sidebar-item-label">3D</span>
              </Button>
            )}
          </div>

          <div className="om-app-sidebar-section" role="group" aria-label={t('Workspace')}>
            <h2 className="om-app-sidebar-section-title">{t('Workspace')}</h2>
            {studiosExpanded || inDrawer ? (
              <Button
                variant="plain"
                type="button"
                className="om-app-sidebar-item"
                aria-expanded={studiosExpanded}
                onPointerEnter={() => scheduleCloseFlyout(70)}
                onClick={toggleStudios}
              >
                <span className="om-app-sidebar-item-icon" aria-hidden="true">
                  <RemixIcon name="stack-line" size={16} />
                </span>
                <span className="om-app-sidebar-item-label">{t('Studios')}</span>
                <RemixIcon
                  name="arrow-down-s-line"
                  size={14}
                  className="om-app-sidebar-chevron"
                  data-expanded={studiosExpanded || undefined}
                />
              </Button>
            ) : (
              <div
                className="om-app-sidebar-split"
                data-open={openFlyout === 'studios' || undefined}
                onPointerEnter={event => scheduleOpenFlyout('studios', event.currentTarget)}
              >
                <Button
                  variant="plain"
                  type="button"
                  className="om-app-sidebar-item om-app-sidebar-split-main"
                  aria-expanded={false}
                  onClick={toggleStudios}
                >
                  <span className="om-app-sidebar-item-icon" aria-hidden="true">
                    <RemixIcon name="stack-line" size={16} />
                  </span>
                  <span className="om-app-sidebar-item-label">{t('Studios')}</span>
                </Button>
                <Button
                  variant="plain"
                  type="button"
                  className="om-app-sidebar-split-trigger"
                  aria-label={`${t('Studios')} · ${t('More Studio')}`}
                  aria-expanded={openFlyout === 'studios'}
                  aria-controls={openFlyout === 'studios' ? 'om-sidebar-flyout-studios' : undefined}
                  onClick={event => toggleFlyoutClick('studios', event.currentTarget.parentElement, event.currentTarget, event.detail === 0)}
                >
                  <RemixIcon name="arrow-right-s-line" size={14} />
                </Button>
              </div>
            )}

            {studiosExpanded && (
              <div className="om-app-sidebar-sublist">
                {orderedStudios.map(studio => {
                  const active = isStudioActive(studio);
                  const badge = 'navBadge' in studio && studio.navBadge !== 'Coming soon' ? studio.navBadge : undefined;
                  const preloadTarget = studio.surface === 'techniques' ? 'skills' : studio.id;
                  return (
                    <div key={studio.id} className="om-app-sidebar-subitem-wrap">
                      <Button
                        variant="plain"
                        type="button"
                        className="om-app-sidebar-item om-app-sidebar-subitem"
                        data-active={active || undefined}
                        aria-current={active ? 'page' : undefined}
                        onPointerEnter={() => {
                          scheduleCloseFlyout(70);
                          prefetchStudioTarget(preloadTarget);
                        }}
                        onFocus={() => prefetchStudioTarget(preloadTarget)}
                        onClick={() => {
                          reportCreativeClick(trackingPage, 'creative_nav', 'nav_studio', { navTarget: studio.id, studio: studio.id, inOverflow: false });
                          navigateAndClose(() => onChooseStudio(studio));
                        }}
                      >
                        <span className="om-app-sidebar-item-icon" aria-hidden="true">
                          <RemixIcon name={studio.icon} size={15} />
                        </span>
                        <span className="om-app-sidebar-item-label">{t(studio.title)}</span>
                        {badge && (
                          <span className="om-badge om-app-sidebar-badge" data-nav-badge={badge} lang="en">
                            {badge}
                          </span>
                        )}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            <div
              className="om-app-sidebar-split"
              data-active={currentPage === 'mcp' || undefined}
              data-open={openFlyout === 'mcp' || undefined}
              onPointerEnter={event => scheduleOpenFlyout('mcp', event.currentTarget)}
            >
              <Button
                variant="plain"
                type="button"
                className="om-app-sidebar-item om-app-sidebar-split-main"
                data-active={currentPage === 'mcp' || undefined}
                aria-current={currentPage === 'mcp' ? 'page' : undefined}
                onPointerEnter={() => prefetchStudioTarget('mcp')}
                onFocus={() => prefetchStudioTarget('mcp')}
                onClick={() => {
                  reportCreativeClick(trackingPage, 'creative_nav', 'nav_mcp', { navTarget: 'mcp', inOverflow: false });
                  navigateAndClose(() => onOpenPage('mcp'));
                }}
              >
                <span className="om-app-sidebar-item-icon" aria-hidden="true">
                  <RemixIcon name="plug-line" size={16} />
                </span>
                <span className="om-app-sidebar-item-label">MCP</span>
              </Button>
              {!inDrawer && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-app-sidebar-split-trigger"
                  aria-label="Generate with Open Design MCP"
                  aria-expanded={openFlyout === 'mcp'}
                  aria-controls={openFlyout === 'mcp' ? 'om-sidebar-flyout-mcp' : undefined}
                  onClick={event => toggleFlyoutClick('mcp', event.currentTarget.parentElement, event.currentTarget, event.detail === 0)}
                >
                  <RemixIcon name="arrow-right-s-line" size={14} />
                </Button>
              )}
            </div>
          </div>
            </>
          )}
        </nav>

        <SidebarTasksSection
          conversations={conversations}
          externalTasks={externalTasks}
          loading={tasksLoading}
          activeTaskId={currentPage === 'agent' ? activeChatId : null}
          activeGameId={activeExternalMirrorId}
          onSelectChat={handleSelectTask}
          onSelectExternalGame={handleSelectExternalGame}
          onNewTask={handleNewTaskFromList}
          onNotify={handleNotifyFromList}
          onPointerEnter={handleTasksPointerEnter}
          renameTask={agentTasks?.rename}
          togglePinTask={agentTasks?.togglePin}
          removeTask={agentTasks?.remove}
          dismissExternalTask={agentTasks?.dismissExternalTask}
          prefetchTask={agentTasks?.prefetch}
          taskResultRead={agentTasks?.taskResultRead}
        />
      </div>

      <div className="om-app-sidebar-upgrade" onPointerEnter={() => scheduleCloseFlyout(70)}>
        <PricingEntry trackingPage={trackingPage} layout="sidebar" onCheckout={onPricingCheckout} />
      </div>
      {!workspaceOnly && (
        <div className="om-app-sidebar-foot" onPointerEnter={() => scheduleCloseFlyout(70)}>
          <div className="om-app-sidebar-foot-account">
            <ApplicationAccountMenu
              variant="sidebar"
              settings={settings}
              openSettings={section => navigateAndClose(() => openSettings(section))}
              trackingPage={trackingPage}
            />
          </div>
          <div className="om-app-sidebar-links">
            <CommunityLink />
            <GitHubLink />
          </div>
        </div>
      )}
      {flyoutPortal}
    </aside>
  );
}

export function AppCollapsedTopBar({
  underTopNav = false,
  sidebarCollapsed = true,
  variant = 'bar',
  overDarkHero = false,
  onExpand,
  currentPage,
  activeChatId,
  specialty,
  motionActive,
  designActive,
  cinemaActive,
  scenarioActive,
  soundTab,
  destination,
  openSettings,
  settings,
  trackingPage,
  pageTitle,
  onOpenPage,
}: Pick<
  AppNavigationProps,
  | 'currentPage'
  | 'activeChatId'
  | 'specialty'
  | 'motionActive'
  | 'designActive'
  | 'cinemaActive'
  | 'scenarioActive'
  | 'soundTab'
  | 'onOpenPage'
  | 'onNewTask'
  | 'onSelectChat'
  | 'onNavigate'
  | 'onChooseStudio'
  | 'onOpenScenario'
  | 'onOpenScenarioHub'
  | 'openSettings'
  | 'openAsset'
  | 'onCommunity'
  | 'onSkill'
  | 'onOpenDesignScene'
  | 'onOpenDesignProject'
  | 'onOpenMotionProject'
  | 'onOpenGame'
  | 'onOpenBrandKit'
  | 'onOpenMcp'
  | 'onNotify'
  | 'destination'
  | 'settings'
  | 'trackingPage'
> & {
  underTopNav?: boolean;
  sidebarCollapsed?: boolean;
  variant?: 'bar' | 'overlay';
  overDarkHero?: boolean;
  onExpand: () => void;
  pageTitle?: string;
}) {
  const { t } = useI18n();
  const agentTasks = useOptionalAgentTasks();
  const isOverlay = variant === 'overlay';
  const activeChatIntent = currentPage === 'agent' && activeChatId
    ? agentTasks?.conversations.find(item => item.id === activeChatId)?.intent ?? null
    : null;
  const activeStudioContext = useEffectiveStudioContext({
    currentPage,
    activeChatId,
    specialty,
    motionActive,
    designActive,
    cinemaActive,
    scenarioActive,
    destination,
    soundTab,
    activeChatIntent,
  });
  const effectiveTitle = pageTitle ?? (underTopNav
    ? activeStudioContext === 'game'
      ? t('Game Studio')
      : activeStudioContext === 'motion'
        ? t('Motion Studio')
        : activeStudioContext === 'design'
          ? t('Design Studio')
          : t('Workspace')
    : undefined);

  return (
    <header
      className="om-app-collapsed-bar"
      data-variant={variant}
      data-under-top-nav={underTopNav || undefined}
      data-over-dark-hero={overDarkHero || undefined}
      data-sidebar-collapsed={sidebarCollapsed || undefined}
    >
      <div className="om-app-collapsed-bar-left">
        {sidebarCollapsed && (
          <div className={isOverlay ? 'om-app-overlay-cluster' : 'om-app-collapsed-actions'}>
            <Tooltip label={t('Open sidebar')} side="bottom">
              <IconButton
                variant="ghost"
                type="button"
                className="motion-icon-button"
                aria-label={t('Open sidebar')}
                onClick={onExpand}
                icon={<RemixIcon name="side-bar-line" size={16} />}
              />
            </Tooltip>
          </div>
        )}
        {!isOverlay && sidebarCollapsed && <span className="om-app-collapsed-divider" aria-hidden="true" />}
        {!isOverlay && (effectiveTitle ? (
          <span className="om-app-collapsed-title">{effectiveTitle}</span>
        ) : sidebarCollapsed ? (
          <Button
            variant="plain"
            type="button"
            className="om-nav-item om-app-brand"
            aria-label={brand.editorName}
            onClick={() => onOpenPage('explore')}
          >
            <BrandLogo variant="editor" compact />
          </Button>
        ) : null)}
      </div>

      {!underTopNav && (
        <div className="om-app-collapsed-bar-right">
          <div className={isOverlay ? 'om-app-overlay-cluster' : 'om-app-collapsed-actions'}>
            {sidebarCollapsed && (
              <div className="om-app-header-links">
                <CommunityLink />
                <GitHubLink />
              </div>
            )}
            {sidebarCollapsed && (
              <ApplicationAccountMenu
                variant="header"
                settings={settings}
                openSettings={openSettings}
                trackingPage={trackingPage}
              />
            )}
          </div>
          <DesktopWindowControls />
        </div>
      )}
    </header>
  );
}
