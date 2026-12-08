import { IconButton } from 'open-design-ui/icon-button';
import { Button } from 'open-design-ui/button';
import type { SkillCategory } from './skillCategories';
import { FieldInput } from "../components/ui/FormField";
import { DisclosureRow } from "../../../packages/design-system/react/DisclosureRow";
import { useProjectArchives, ProjectArchiveMenu, type ProjectArchiveActions } from './ProjectArchives';
import type { GalleryTemplate } from '../../../shared/catalog';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import type { McpClient } from './mcpClients';
import { creativeStudios, type CreativeStudio, type TechniqueStudio } from '../../../shared/studio-catalog';
import type { Modality } from '../../../shared/gateway';
import { hasStudioHome, scenesForStudio, studioDestination, studioDraftKey, type StudioDestination } from './studioDestinations';
import type { AssetDraft } from './AssetComposer';
import type { SkillParameters } from './skillCatalog';
import { Component, Suspense, useState, useRef, useCallback, useEffect, useMemo, useTransition, type ReactNode } from 'react';
import { useInRouterContext, useLocation } from 'react-router';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { useI18n } from '../i18n/I18n';
import { MotionIcon } from './icons';
import { RemixIcon } from '../icons/RemixIcons';
import { navigateWorkspace, useWorkspace } from './useWorkspace';
import { Tooltip } from '../components/ui/Tooltip';
import { Dialog } from '@base-ui/react/dialog';
import { StudioConnectionToast } from '../components/StudioConnectionToast';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { isConnectionFailure } from '../components/ui/errorNoticeMessage';
import { preservePresentation, workspacePresentation, type ProviderSetupEntry } from '../../../shared/workspace-url';
import type { DesktopMenuAction } from '../../../shared/platform-host';
import { exportDesktopDiagnosticBundle, getDesktopBridge, openExternalUrl } from '../utils/platformHost';
import { discord } from './CommunityLink';
import { GITHUB_REPOSITORY } from './githubRepository';
import { trackMotion } from './tracking';
import { WorkspaceUtilityActions } from './ApplicationChrome';
import { AppCollapsedTopBar, AppSidebar, DesktopWindowControls, preloadSidebarFlyoutMenus, type AppNavigationProps } from './AppSidebar';
import { SourceUpdateNotice } from './SourceUpdateNotice';
import { AgentTasksProvider } from '../super-agent/AgentTasksContext';
import { BlackFridayTopBanner } from './BlackFridayTopBanner';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { isMagi2ModalRouteSuppressed } from './magi2LaunchModalSuppression';
import { MonetizationGateModal } from './monetization/MonetizationGateModal';
import { dismissBannerToday, shouldShowBlackFridayBanner, useExploreCampaign, useMinuteCondition } from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import type { McpEntry } from './pageTracking';
import { WorkspaceProjectsButton } from './WorkspaceProjectsButton';
import { getSuperAgentMotionEmbedConfig } from './superAgentMotionBridge';
import { Skeleton } from '../components/ui/Skeleton';
import { changesWorkspaceDestination, defaultDesignScene, isLegacyWorkspaceHref, isUnsettledModelHubHref, readWorkspacePage, unresolvedCreateSceneId, workspacePageHref, type SettingsSection, type SuperAgentRouteMode, type WorkspacePage, type WorkspacePagePatch } from './workspacePageRouting';
import { peekCachedGateway } from './gatewayClient';
import { useMediaCatalog } from './useMediaCatalog';
import type { SoundTabId } from './soundTabs';
import { WORKSPACE_LOCATION_CHANGED, initializeWorkspaceHistory, navigateWorkspaceHistory, readLocationWorkspaceSource, restoreWorkspaceSource, workspaceHistoryIndex, workspaceHistorySource, workspaceSettingsSource, writeWorkspaceHistory } from '../utils/workspaceHistory';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { clickMethod, searchStarted, trackStudioClick } from './editorTracking';
import { reportCreativePageView } from './exploreTracking';
import type { ScenarioId } from '../../../shared/scenarios';
import { isWorkspacePageOpen, resolveNavTrackingPage, resolveRouteArrival, routeArrivalTarget } from '../router/routeRegistry';
import { RouteViewport } from '../router/RouteViewport';
import { OverlayLayer } from '../router/OverlayLayer';
import { StudioRouterProvider } from '../router/createAppRouter';
import { useWorkspaceBlocker } from '../router/useWorkspaceBlocker';
import { preloadAllWorkspacePages, preloadStudioRoute } from '../router/lazyPages';
import { scheduleIdleRouteWarmup } from '../router/routePrefetch';

export type { WorkspaceSurfaceKey } from './WorkspaceChromeContext';

// The home top bar pulls in the studio scene catalog, so it loads on demand instead of with the entry shell.
const LazyHomeTopNav = lazyWithChunkReload(() => import('./HomeTopNav').then(m => ({ default: m.HomeTopNav })));

const LazyMagi2LaunchModal = lazyWithChunkReload(() =>
  import('./Magi2LaunchModal').then(m => ({ default: m.Magi2LaunchModal })),
);

class OptionalModalErrorBoundary extends Component<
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

export function preloadWorkspaceSurface(surface: WorkspaceSurfaceKey): void {
  preloadStudioRoute(surface === 'scenarios' ? 'workflows' : surface);
}

export async function preloadAllWorkspaceSurfaces(): Promise<void> {
  await Promise.all([preloadAllWorkspacePages(), preloadSidebarFlyoutMenus()]);
}

import { WorkspaceChromeContext, useWorkspaceChrome, type WorkspaceChrome, type WorkspaceSurfaceKey, type EditorGuard } from './WorkspaceChromeContext';
export { useWorkspaceChrome, useOptionalWorkspaceChrome, type EditorGuard } from './WorkspaceChromeContext';

type WorkspaceFrameProps = {
  children: ReactNode; waitForSaves: () => Promise<void>; projectId?: string; sessionId?: string; blocked?: boolean; message?: string; saveState?: string; onLibraryClose?: () => void; onNavigate?: (targetHref?: string) => void;
};

export function WorkspaceFrame(props: WorkspaceFrameProps) {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return (
      <StudioRouterProvider>
        <WorkspaceFrameInner {...props} />
      </StudioRouterProvider>
    );
  }
  return <WorkspaceFrameInner {...props} />;
}

function WorkspaceFrameInner({ children, waitForSaves, projectId, sessionId, blocked = false, message = '', saveState = '', onLibraryClose, onNavigate }: WorkspaceFrameProps) {
  const { t, locale } = useI18n();
  const routerLocation = useLocation();
  const pendingCreateScene = unresolvedCreateSceneId(routerLocation.search, routerLocation.hash, routerLocation.pathname);
  const dynamicRouteCatalog = useMediaCatalog(Boolean(pendingCreateScene));
  const routeCapabilities = dynamicRouteCatalog.catalog?.capabilities ?? peekCachedGateway()?.capabilities;
  const routeCapabilitiesRef = useRef(routeCapabilities);
  routeCapabilitiesRef.current = routeCapabilities;
  const [page, setPage] = useState(() => readWorkspacePage(routerLocation.search, routerLocation.hash, routerLocation.pathname, routeCapabilities));
  const [navPage, setNavPage] = useState(page);
  const [source, setSource] = useState(() => readLocationWorkspaceSource(routerLocation.state));
  const [isRoutePending, startRouteTransition] = useTransition();
  const sourceUrl = source ? new URL(source.href) : null;
  const sourcePage = sourceUrl && readWorkspacePage(sourceUrl.search, sourceUrl.hash, sourceUrl.pathname, routeCapabilities);
  const fromExplore = sourcePage?.explore && !sourcePage.templates && !sourcePage.template;
  const fromSuperAgent = Boolean(sourcePage?.superAgent && !sourcePage.templates && !sourcePage.template);
  const { settings, assets: assetsOpen, skills: skillsOpen, templates: libraryRequested } = page;
  const standaloneMcp = settings === 'mcp' && !page.mcpInSettings;
  const detailOnly = Boolean(page.template) && !libraryRequested;
  const connectionsOpen = libraryRequested || detailOnly;
  const hostChrome = window.parent !== window && new URLSearchParams(routerLocation.search).get('hostChrome') === '1';
  const superAgentEmbed = getSuperAgentMotionEmbedConfig(routerLocation.search);
  const showProjectNavigation = !hostChrome || Boolean(superAgentEmbed);
  const templatesPage = libraryRequested && !hostChrome;
  // Resource pages cover the editor without unmounting it.
  const pageOpen = isWorkspacePageOpen(page, templatesPage);
  const lastExplore = useRef({ community: page.community, medium: page.medium });
  if (page.explore) lastExplore.current = { community: page.community, medium: page.medium };
  const lastAgentChat = useRef<string | null>(page.superAgentChat);
  if (page.superAgent && page.superAgentChat) {
    lastAgentChat.current = page.superAgentChat;
  } else if (page.superAgent && !page.superAgentChat) {
    lastAgentChat.current = null;
  }
  const skillBriefs = useRef(new Map<string, SkillParameters>());
  const studioDrafts = useRef(new Map<string, AssetDraft>());
  const [studioVisit, setStudioVisit] = useState(0);
  const [agentHomeVisit, setAgentHomeVisit] = useState(0);
  const libraryOpen = useRef(libraryRequested);
  const libraryClosed = useRef(onLibraryClose); libraryClosed.current = onLibraryClose;
  useEffect(() => {
    const sync = (search: string, hash: string, pathname: string, locationState?: unknown) => {
      const next = readWorkspacePage(search, hash, pathname, routeCapabilitiesRef.current ?? peekCachedGateway()?.capabilities);
      if (libraryOpen.current && !next.templates) libraryClosed.current?.();
      libraryOpen.current = next.templates;
      const nextSource = locationState !== undefined ? readLocationWorkspaceSource(locationState) : workspaceHistorySource();
      setNavPage(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      startRouteTransition(() => {
        setPage(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
        setSource(previous => previous?.index === nextSource?.index && previous?.href === nextSource?.href ? previous : nextSource);
      });
    };
    sync(routerLocation.search, routerLocation.hash, routerLocation.pathname, routerLocation.state);
    const onLocationChanged = () => sync(location.search, location.hash, location.pathname);
    window.addEventListener(WORKSPACE_LOCATION_CHANGED, onLocationChanged);
    return () => {
      window.removeEventListener(WORKSPACE_LOCATION_CHANGED, onLocationChanged);
    };
  }, [routerLocation, routeCapabilities]);
  useEffect(() => scheduleIdleRouteWarmup(), []);
  useEffect(() => {
    const capabilities = routeCapabilitiesRef.current ?? peekCachedGateway()?.capabilities;
    if (isLegacyWorkspaceHref(location.search, page, location.pathname)) writeWorkspaceHistory(workspacePageHref(location.href, { studio: page.studio }, capabilities), true);
    else if (isUnsettledModelHubHref(location.search, location.hash, location.pathname)) writeWorkspaceHistory(workspacePageHref(location.href, {}, capabilities), true);
  }, [page]);
  const navigatePage = useCallback((patch: WorkspacePagePatch, replace = false, mode?: 'from-page' | 'keep') => {
    const current = new URL(location.href);
    const capabilities = routeCapabilitiesRef.current ?? peekCachedGateway()?.capabilities;
    const target = new URL(workspacePageHref(current.href, patch, capabilities), current);
    initializeWorkspaceHistory();
    const index = workspaceHistoryIndex();
    const origin = !replace && index !== null && target.href !== current.href ? { href: current.href, index } : null;
    let nextSource = workspaceHistorySource();
    if (mode === 'from-page') {
      if (origin) nextSource = origin;
    } else if (mode !== 'keep' && changesWorkspaceDestination(patch)) {
      nextSource = null;
    }
    const isSettingsCenter = (url: URL) => {
      const parsed = readWorkspacePage(url.search, url.hash, url.pathname);
      return Boolean(parsed.settings) && parsed.settings !== 'brand-kit' && (parsed.settings !== 'mcp' || parsed.mcpInSettings);
    };
    let settingsSource = null;
    if (isSettingsCenter(target)) {
      settingsSource = isSettingsCenter(current) ? workspaceSettingsSource() : origin;
    }
    writeWorkspaceHistory(target, replace, { page: nextSource, settings: settingsSource });
  }, []);
  const presentation = workspacePresentation(location.search);
  const guard = useRef<EditorGuard | null>(null);
  const [editorState, setEditorState] = useState<Pick<EditorGuard, 'blocked' | 'saveState' | 'message'> | null>(null);
  const registerEditor = useCallback((value: EditorGuard | null) => {
    guard.current = value;
    setEditorState(previous => previous?.blocked === value?.blocked && previous?.saveState === value?.saveState && previous?.message === value?.message ? previous : value);
  }, []);
  const beforeViewChange = useCallback(async () => {
    if (guard.current?.blocked) throw new Error(guard.current.message || t('Working…'));
    await (guard.current?.waitForSaves ?? waitForSaves)();
  }, [waitForSaves, t]);
  const navigate = useCallback((url: string, replace = false) => {
    if (!onNavigate) { navigateWorkspace(url, replace); return; }
    const target = preservePresentation(url, location.search);
    void navigateWorkspaceHistory(target, replace).then(() => {
      onNavigate(target);
    });
  }, [onNavigate]);
  const workspace = useWorkspace(beforeViewChange, projectId, sessionId, navigate, { externalHistoryGuard: Boolean(onNavigate) });
  const fallbackActingRef = useRef(false);
  const [blockerError, setBlockerError] = useState<{ message: string } | null>(null);
  useEffect(() => { setBlockerError(null); }, [projectId, sessionId]);
  const handleBlockedError = useCallback((errorMessage: string | null) => {
    setBlockerError(errorMessage ? { message: errorMessage } : null);
  }, []);
  useWorkspaceBlocker({
    enabled: Boolean(onNavigate),
    actingRef: workspace.actingRef ?? fallbackActingRef,
    waitForSaves: beforeViewChange,
    onBlockedError: handleBlockedError,
    onProjectChangeProceed: onNavigate,
  });
  const navigationError = blockerError ?? workspace.navigationError;
  const navigationToast = useToast();
  useEffect(() => {
    if (!navigationError) return;
    const id = navigationToast.showToast(navigationError.message, 'error', 'feedback');
    return () => navigationToast.dismissToast(id);
  }, [navigationError, navigationToast.showToast, navigationToast.dismissToast]);
  const connectionEntry = useRef<McpEntry>('direct_link');
  // A later visit through history or a pasted link has no control behind it.
  useEffect(() => { if (settings !== 'mcp') connectionEntry.current = 'direct_link'; }, [settings]);
  const libraryTrigger = useRef<HTMLElement | null>(null);
  const skillsTrigger = useRef<HTMLElement | null>(null);
  const skillsReturnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (skillsOpen) return;
    const trigger = skillsReturnFocus.current;
    skillsReturnFocus.current = null;
    skillsTrigger.current = null;
    if (page.explore && !page.templates) trigger?.focus({ preventScroll: true });
  }, [skillsOpen, page.explore, page.templates]);
  const cardPreview = useRef<{ template: GalleryTemplate; locale: string } | null>(null);
  const closeStandalonePreview = () => {
    // A card pushes one preview entry. Copied links start a new history session at index zero.
    if (onNavigate && (workspaceHistoryIndex() ?? 0) > 0) history.back();
    else writeWorkspaceHistory(workspacePageHref(location.href, { template: null }, routeCapabilitiesRef.current ?? peekCachedGateway()?.capabilities), true);
  };
  const collectionSkillTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (page.skill) return;
    if (page.templateCollection === 'black-friday') collectionSkillTrigger.current?.focus({ preventScroll: true });
    collectionSkillTrigger.current = null;
  }, [page.templateCollection, page.skill]);
  const [narrow, setNarrow] = useState(() => window.innerWidth < 768);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [appSidebarOpen, setAppSidebarOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('openmotion.app-sidebar.open');
      if (saved === '0' || saved === 'false') return false;
      if (saved === '1' || saved === 'true') return true;
    } catch { /* Ignore unavailable storage. */ }
    return true;
  });
  const [appSidebarDrawerOpen, setAppSidebarDrawerOpen] = useState(false);
  useEffect(() => setAppSidebarDrawerOpen(false), [routerLocation.key]);
  const updateAppSidebarOpen = useCallback((next: boolean) => {
    setAppSidebarOpen(next);
    if (!narrow) {
      try { localStorage.setItem('openmotion.app-sidebar.open', next ? '1' : '0'); } catch { /* Ignore unavailable storage. */ }
    }
  }, [narrow]);
  const [bfBannerShown, setBfBannerShown] = useMinuteCondition(shouldShowBlackFridayBanner);
  const exploreCampaign = useExploreCampaign(lastExplore.current);
  const exploreShowsHero = exploreCampaign.showHero && page.explore && !templatesPage && !settings;
  // Explore home carries its own Black Friday hero and card, so the top banner stays off there (other pages keep it).
  const onExploreHome = page.explore && !templatesPage && !settings && !page.community && !page.medium;
  const bfBannerVisible = !hostChrome && bfBannerShown && !onExploreHome;
  const closeBfBanner = useCallback(() => { dismissBannerToday(); setBfBannerShown(false); }, [setBfBannerShown]);
  const expireBfBanner = useCallback(() => setBfBannerShown(false), [setBfBannerShown]);
  const [projectQuery, setProjectQuery] = useState('');
  const editorRoute = !settings && !pageOpen;
  const editorActive = editorRoute && !connectionsOpen;
  const motionTemplatesOpen = page.motion && !templatesPage && !settings;
  const previousOperationError = useRef('');
  useEffect(() => {
    const currentError = workspace.errorSource === 'operation' ? workspace.error : '';
    const previousError = previousOperationError.current;
    previousOperationError.current = currentError;
    if (!currentError || currentError === previousError || !motionTemplatesOpen) return;
    navigationToast.showToast(currentError, 'error', 'feedback');
    workspace.clearError();
  }, [motionTemplatesOpen, workspace.errorSource, workspace.error, workspace.clearError, navigationToast.showToast]);
  useEffect(() => setSidebarOpen(false), [editorRoute]);
  const navigationCollapsed = !editorActive;
  const toggleSidebar = useCallback(() => setSidebarOpen(open => !open), []);
  const openEditor = () => { navigatePage({ motion: false, templates: false }); if (narrow) setSidebarOpen(false); };
  const openAssets = useCallback(() => { navigatePage({ assets: true, assetId: null, assetVersion: null, templates: false }); }, [navigatePage]);
  const openSkills = useCallback((skillCategory: SkillCategory | null = null, trigger?: HTMLElement) => {
    skillsTrigger.current = trigger ?? null;
    navigatePage({ skills: true, skill: null, skillCategory, templates: false });
  }, [navigatePage]);
  const openSettings = useCallback((section: SettingsSection, entry?: McpEntry) => {
    if (entry) connectionEntry.current = entry;
    navigatePage({ settings: section, mcpInSettings: section === 'mcp', assets: false, skills: false, templates: false },
      false, entry ? 'from-page' : undefined);
  }, [navigatePage]);
  const applicationRef = useRef<HTMLDivElement>(null);
  const openHome = useCallback(() => {
    navigatePage({ explore: true, community: null, medium: null, templates: false });
    requestAnimationFrame(() => applicationRef.current?.querySelector<HTMLButtonElement>('.om-app-sidebar-slot:not([data-collapsed="true"]) .om-app-brand, .om-app-collapsed-bar .om-app-brand, .om-app-collapsed-bar button')?.focus());
  }, [navigatePage]);
  const closeSettings = () => {
    const settingsSource = workspaceSettingsSource();
    if (!settingsSource || !restoreWorkspaceSource(settingsSource)) openHome();
  };
  useEffect(() => {
    const open = () => openSettings('local');
    window.addEventListener('motion:agents-open', open);
    return () => window.removeEventListener('motion:agents-open', open);
  }, [openSettings]);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => {
      // Close the desktop list in the same render that enables the modal drawer.
      if (query.matches) {
        setSidebarOpen(false);
      }
      setAppSidebarDrawerOpen(false);
      setNarrow(query.matches);
    };
    query.addEventListener('change', update); return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ',') { event.preventDefault(); openSettings('general'); }
      if (editorActive && event.altKey && event.key.toLowerCase() === 'b') { event.preventDefault(); toggleSidebar(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [editorActive, openSettings, toggleSidebar]);
  const libraryBusy = workspace.busy || blocked || Boolean(editorState?.blocked);
  const switchingDisabled = libraryBusy || !workspace.status;
  const motionEditorDisabled = switchingDisabled || workspace.projects.length === 0;
  const openMotionEditor = async (selection: 'first' | 'last') => {
    if (motionEditorDisabled) return;
    const current = projectId ?? workspace.activeProjectId;
    const previous = selection === 'last' ? workspace.projects.find(project => project.id === current) : undefined;
    const target = previous ?? workspace.projects[0];
    if (!target) return;
    if (target.id === projectId) openEditor();
    else if (!await workspace.open('projects', target.id) && !motionTemplatesOpen) {
      navigationToast.showToast(t('Could not open project'), 'error', 'feedback');
    }
  };
  const archives = useProjectArchives(workspace, beforeViewChange, switchingDisabled, () => { if (narrow) setSidebarOpen(false); });
  const reconnecting = Boolean(workspace.connectionError && isConnectionFailure(workspace.connectionError));
  const workspaceNotice = workspace.errorSource === 'connection' && reconnecting ? '' : workspace.error;
  const notice = workspaceNotice || message || editorState?.message || "";
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null);
  const noticeKey = `${workspaceNotice ? workspace.errorSource : 'editor'}:${notice || ''}`;
  // Hiding a notice never clears an editor's write guard. New errors reset the dismissal.
  const visibleNotice = notice && dismissedNotice !== noticeKey;
  if (!notice && dismissedNotice !== null) setDismissedNotice(null);
  const openLibraryImplRef = useRef<WorkspaceChrome['openLibrary']>(() => {});
  openLibraryImplRef.current = (trigger, template, collection) => {
    if (templatesPage && !page.creators && page.templateCollection === (collection ?? null) && !template) return;
    libraryTrigger.current = trigger ?? null;
    workspace.clearError();
    const openCollection = Boolean(collection) || !template;
    cardPreview.current = !openCollection && template ? { template, locale } : null;
    navigatePage({ templates: openCollection, template: template?.id ?? null, templateCollection: openCollection ? (collection ?? null) : null, creators: false, creator: null, ...(page.templateCollection === 'black-friday' && { skill: null }) },
      false, collection === 'black-friday' && page.explore && !connectionsOpen ? 'from-page' : undefined);
  };
  const openLibrary: WorkspaceChrome['openLibrary'] = useCallback((trigger, template, collection) => {
    openLibraryImplRef.current(trigger, template, collection);
  }, []);
  const openMotionTemplates = useCallback((trigger?: HTMLElement) => {
    openLibrary(trigger);
    if (narrow) setSidebarOpen(false);
  }, [openLibrary, narrow]);
  const openInSuperAgent = useCallback((payload: SuperAgentHandoffPayload) => {
    queueSuperAgentHandoff(payload);
    preloadWorkspaceSurface('agent');
    navigatePage({
      superAgent: true,
      superAgentChat: payload.newChat === false ? lastAgentChat.current : null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
      template: null,
    });
  }, [navigatePage]);
  const openSuperAgentChat = useCallback((chatId: string) => {
    preloadWorkspaceSurface('agent');
    navigatePage({ superAgent: true, superAgentChat: chatId, settings: null, assets: false, skills: false, templates: false, template: null });
  }, [navigatePage]);
  const openConnections = useCallback((entry: McpEntry) => {
    connectionEntry.current = entry;
    navigatePage({ settings: 'mcp', templates: false }, false, 'from-page');
  }, [navigatePage]);
  const openModelSettings = useCallback(() => openSettings('providers'), [openSettings]);
  const openProviderSettings = useCallback((provider?: string, entryFrom?: ProviderSetupEntry) => navigatePage(
    { settings: 'providers', provider: provider ?? null, ...(entryFrom ? { entryFrom } : {}), assets: false, skills: false, templates: false },
    false,
    entryFrom ? 'from-page' : undefined,
  ), [navigatePage]);
  const openAccountSettings = useCallback(() => openSettings('account'), [openSettings]);
  const openSubscriptionSettings = useCallback(() => openSettings('subscription'), [openSettings]);
  const effectiveSaveState = editorState?.saveState || saveState;
  const [sourceUpdateAnchor, setSourceUpdateAnchor] = useState<HTMLElement | null>(null);
  const chromeAssetsOpen = assetsOpen && !settings && !templatesPage;
  const chromeSkillsOpen = skillsOpen && !settings;
  const chromeSettingsOpen = Boolean(settings) || pageOpen;
  const projectNavigation = useMemo(() => (
    showProjectNavigation && editorActive ? <span className="motion-project-navigation-trigger" hidden={sidebarOpen && !narrow}>
      <WorkspaceProjectsButton applicationRef={applicationRef} expanded={sidebarOpen} previewEnabled={!narrow && !sidebarOpen} onToggle={toggleSidebar}>
        {close => <WorkspaceSidebar archives={archives} currentId={projectId} close={close} expand={() => { close(); toggleSidebar(); }} onNavigate={close} query={projectQuery} setQuery={setProjectQuery} openSettings={openSettings} openTemplates={openMotionTemplates} />}
      </WorkspaceProjectsButton>
    </span> : null
  ), [showProjectNavigation, editorActive, sidebarOpen, narrow, toggleSidebar, archives, projectId, projectQuery, openSettings, openMotionTemplates]);
  const value: WorkspaceChrome = useMemo(() => ({
    workspace,
    switchingDisabled,
    saveState: effectiveSaveState,
    registerEditor,
    beforeViewChange,
    openLibrary,
    openConnections,
    openModelSettings,
    openProviderSettings,
    openAccountSettings,
    openSubscriptionSettings,
    openHome,
    openAssets,
    openInSuperAgent,
    openSuperAgentChat,
    preloadSurface: preloadWorkspaceSurface,
    assetsOpen: chromeAssetsOpen,
    openSkills,
    skillsOpen: chromeSkillsOpen,
    toggleSidebar,
    sidebarOpen,
    navigationCollapsed,
    projectNavigation,
    settingsOpen: chromeSettingsOpen,
    setSourceUpdateAnchor,
  }), [
    workspace,
    switchingDisabled,
    effectiveSaveState,
    registerEditor,
    beforeViewChange,
    openLibrary,
    openConnections,
    openModelSettings,
    openProviderSettings,
    openAccountSettings,
    openSubscriptionSettings,
    openHome,
    openAssets,
    openInSuperAgent,
    openSuperAgentChat,
    chromeAssetsOpen,
    openSkills,
    chromeSkillsOpen,
    toggleSidebar,
    sidebarOpen,
    navigationCollapsed,
    projectNavigation,
    chromeSettingsOpen,
  ]);
  const openSkill = (skill: string) => {
    const specialty = creativeStudios.find((entry): entry is TechniqueStudio => entry.surface === 'techniques' && entry.techniques.some(id => id === skill));
    navigatePage({ ...(specialty ? { specialty } : { skills: true }), skill, templates: false, ...lastExplore.current });
  };
  const selectAssetRoute = useCallback((assetId: string | null, assetVersion: string | null) => {
    if (readWorkspacePage(location.search, location.hash, location.pathname).assets) navigatePage({ assetId, assetVersion });
  }, [navigatePage]);
  const openStudio = (studio: StudioDestination | null, seed?: string | AssetDraft, fromPage = false) => {
    // A brief started from a technique studio keeps its Skill so its draft stays separate from other studios' briefs.
    const skill = typeof seed === 'object' && (studio?.studio.surface === 'techniques' || (studio?.landing && page.specialty)) ? page.skill : null;
    if (studio && seed) {
      studioDrafts.current.set(studioDraftKey(studio, skill), typeof seed === 'string'
        ? { modality: studio.scene.modality, prompt: seed, references: [] }
        : seed);
      setStudioVisit(number => number + 1);
    }
    navigatePage({ studio, skill, settings: null, assets: false, skills: false, templates: false, ...lastExplore.current },
      false, fromPage ? 'from-page' : undefined);
  };
  const openStudioFromPage = (studio: StudioDestination, seed?: string | AssetDraft) => openStudio(studio, seed, true);
  const chooseStudio = (entry: CreativeStudio, kind?: Modality, fromPage = false) => {
    if (entry.surface === 'techniques') navigatePage({ specialty: entry, skill: null, templates: false, ...lastExplore.current });
    // Motion Studio opens Super Agent in its motion mode directly (scenes + composer on top, templates below).
    else if (entry.surface === 'editor') navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: 'motion', settings: null, templates: false }, false, fromPage ? 'from-page' : undefined);
    // Design Studio opens Super Agent in its design mode (prompt box on top, templates below), not the design landing.
    else if (entry.id === 'design' && !kind) navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: 'design', superAgentDesignModule: defaultDesignScene, settings: null, templates: false }, false, fromPage ? 'from-page' : undefined);
    else if (entry.id === 'cinema' && !kind) navigatePage({ cinemaLanding: true, templates: false, ...lastExplore.current }, false, fromPage ? 'from-page' : undefined);
    else if (!kind && hasStudioHome(entry)) openStudio({ ...studioDestination(entry, page.studio?.studio.id === entry.id ? page.studio.scene.id : null), home: true }, undefined, fromPage);
    else if (kind === 'audio') {
      const keepCurrent = page.studio?.studio.id === entry.id && page.studio.scene.modality === 'audio';
      const target = {
        ...studioDestination(entry, keepCurrent ? page.studio!.scene.id : scenesForStudio(entry).find(scene => scene.modality === 'audio')?.id, keepCurrent ? page.studio!.model : null),
        mediaTab: true as const,
      };
      navigatePage({ studio: target, soundTab: keepCurrent ? page.soundTab ?? null : null, skill: null, settings: null, assets: false, skills: false, templates: false, ...lastExplore.current },
        false, fromPage ? 'from-page' : undefined);
    } else if (page.studio?.studio.id === entry.id && (!kind || page.studio.scene.modality === kind)) {
      openStudio(studioDestination(entry, page.studio.scene.id, page.studio.model), undefined, fromPage);
    } else openStudio(studioDestination(entry, scenesForStudio(entry).find(scene => scene.modality === kind)?.id), undefined, fromPage);
  };
  const openAudioNav = (studio: StudioDestination, soundTab?: SoundTabId | null) => {
    navigatePage({ studio, soundTab: soundTab ?? null, skill: null, settings: null, assets: false, skills: false, templates: false, ...lastExplore.current });
  };
  const openModel = (modelOverview: string, fromPage = false) =>
    navigatePage({ modelOverview, templates: false, ...lastExplore.current }, false, fromPage ? 'from-page' : undefined);
  const openModelFromPage = (id: string) => openModel(id, true);
  const openModelHub = (modelHub: string) => navigatePage({ modelHub, templates: false, ...lastExplore.current }, false, 'from-page');
  const openScenarioHub = useCallback((fromPage = false) => {
    navigatePage({ scenarioHub: true, scenarioCategory: null, templates: false, ...lastExplore.current }, false, fromPage ? 'from-page' : undefined);
  }, [navigatePage]);
  const openScenario = useCallback((scenario: ScenarioId, runId?: string, fromPage = false, scenarioEntry?: WorkspacePage['scenarioEntry']) => {
    navigatePage({ scenario, scenarioEntry, scenarioRun: runId ?? null, scenarioStep: null, templates: false, ...lastExplore.current }, false, fromPage ? 'from-page' : undefined);
  }, [navigatePage]);
  const visibleSettings = templatesPage || standaloneMcp ? null : settings;
  const superAgentActive = page.superAgent && !visibleSettings && !templatesPage;
  const currentPage = templatesPage || page.explore || skillsOpen ? 'explore' : standaloneMcp ? 'mcp' : superAgentActive ? 'agent' : null;
  // Count arrivals to template and discovery pages. Media forms report their own scene views.
  const routeView = resolveRouteArrival(page, templatesPage);
  useEffect(() => {
    if (!routeView) return;
    const hasProject = Boolean(projectId);
    if (routeView === 'explore') reportCreativePageView('explore', hasProject, { community: page.community, medium: page.medium ?? 'all' });
    else if (routeView.startsWith('model:')) reportCreativePageView('model_overview', hasProject, { model: page.modelOverview });
    else reportCreativePageView('creative_studio', hasProject, routeArrivalTarget(routeView, page));
    // Only an arrival counts; filter changes within Explore are reported as clicks.
  }, [routeView]);
  const navTrackingPage = resolveNavTrackingPage(page, { templatesPage, standaloneMcp });
  // Keep listening for checkout returns after the sidebar drawer closes.
  const markPricingCheckout = useCheckoutReturnRefresh(navTrackingPage, 'header_pricing', undefined, { enabled: !hostChrome });
  const returnToExplore = () => {
    if (source && fromExplore && restoreWorkspaceSource(source)) return;
    const filters = page.motion || page.cinemaLanding || page.modelOverview || page.modelHub || page.specialty || page.scenarioHub || page.scenario || page.studio || page.skills
      ? { community: page.community, medium: page.medium } : lastExplore.current;
    navigatePage({ explore: true, templates: false, ...filters });
  };
  const returnToSuperAgent = () => {
    if (source && fromSuperAgent && restoreWorkspaceSource(source)) return;
    const chat = sourcePage?.superAgentChat ?? lastAgentChat.current;
    navigatePage({
      superAgent: true,
      superAgentChat: chat,
      superAgentMode: chat ? null : (sourcePage?.superAgentMode ?? 'game'),
      templates: false,
    });
  };
  const closeSkills = () => {
    skillsReturnFocus.current = skillsTrigger.current;
    returnToExplore();
  };
  const openMcp = (client?: McpClient, example?: string, fromPage = false) => {
    connectionEntry.current = 'app_header';
    navigatePage({ settings: 'mcp', templates: false, mcpExample: example ?? null, ...(client && { client, setup: 'agent' }) },
      false, fromPage ? 'from-page' : undefined);
  };
  const openPage = (target: 'explore' | 'mcp' | 'agent', client?: McpClient, example?: string) => {
    if (target === 'explore') { openHome(); return; }
    if (target === 'agent') {
      if (!superAgentActive && lastAgentChat.current) {
        navigatePage({ superAgent: true, superAgentChat: lastAgentChat.current, superAgentMode: null, settings: null, templates: false, template: null });
        return;
      }
      navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: 'game', settings: null, templates: false, template: null });
      setAgentHomeVisit(visit => visit + 1);
      return;
    }
    openMcp(client, example);
  };
  const openAgentStart = (mode: SuperAgentRouteMode | null) => {
    navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: mode, settings: null, templates: false });
  };
  const desktopMenuHandlerRef = useRef<(action: DesktopMenuAction) => void>(() => {});
  desktopMenuHandlerRef.current = action => {
    if (action === 'open-settings') openSettings('general');
    else if (action === 'open-about') openSettings('about');
    else if (action === 'open-help') openSettings('help');
    else if (action === 'open-agent-runtimes') openSettings('local');
    else if (action === 'open-mcp-connect') openMcp();
    else if (action === 'new-project') navigatePage({ explore: true, templates: false });
    else if (action === 'check-updates') {
      void getDesktopBridge()?.checkForUpdates();
      openSettings('about');
    } else if (action === 'export-logs') {
      void exportDesktopDiagnosticBundle().then(result => {
        if (result.ok) {
          navigationToast.showToast(t('Diagnostic logs exported'), 'info', 'feedback');
        } else if (!result.canceled) {
          navigationToast.showToast(
            result.error || t('Could not export diagnostics. Use the command line if Studio cannot connect.'),
            'error',
            'feedback',
          );
        }
      });
    } else if (action === 'report-issue') {
      void openExternalUrl(`${GITHUB_REPOSITORY}/issues/new/choose`);
    } else if (action === 'join-community-discord') {
      void openExternalUrl(discord.href);
    } else if (action === 'reload-app') {
      window.location.reload();
    }
  };
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge || typeof bridge.subscribeMenuActions !== 'function') return;
    return bridge.subscribeMenuActions(action => desktopMenuHandlerRef.current(action));
  }, []);
  const showStudioBackToExplore = page.studio?.scene.modality === 'image' && fromExplore && !sourcePage.community && !sourcePage.medium;
  const openTemplateFromOverlay = (id: string) => {
    if (!switchingDisabled) void (sessionId ? workspace.createArtifact(sessionId, id) : workspace.startSession(undefined, id));
  };
  const overlaySharedProps = {
    page,
    projectId,
    sessionId,
    locale,
    connectionsOpen,
    templatesPage,
    detailOnly,
    libraryBusy,
    switchingDisabled,
    workspaceError: workspace.error,
    cardPreview,
    libraryTrigger,
    collectionSkillTrigger,
    navigatePage,
    beforeViewChange,
    closeStandalonePreview,
    returnToExplore,
    openSkill,
    openScenario,
    openProject: (id: string) => workspace.open('projects', id),
    openTemplate: openTemplateFromOverlay,
  };
  const navTemplatesPage = navPage.templates && !hostChrome;
  const navConnectionsOpen = navPage.templates || (Boolean(navPage.template) && !navPage.templates);
  const navStandaloneMcp = navPage.settings === 'mcp' && !navPage.mcpInSettings;
  const navSettings = navTemplatesPage || navStandaloneMcp ? null : navPage.settings;
  const navSuperAgentActive = navPage.superAgent && !navSettings && !navTemplatesPage;
  const navCurrentPage = navTemplatesPage || navPage.explore || ((Boolean(navPage.modelHub) || Boolean(navPage.modelOverview)) && !navSettings) || (navPage.skills && !navSettings) ? 'explore' : navStandaloneMcp ? 'mcp' : navSuperAgentActive ? 'agent' : null;
  const navEditorRoute = !navSettings && !isWorkspacePageOpen(navPage, navTemplatesPage);
  const navEditorActive = navEditorRoute && !navConnectionsOpen;

  const openNewAgentTask = useCallback(() => {
    navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: null, settings: null, assets: false, skills: false, templates: false, template: null });
    setAgentHomeVisit(visit => visit + 1);
  }, [navigatePage]);

  const navDesignWorkflow = navPage.scenarioEntry === 'design';
  const collapsedPageTitle = (() => {
    if (navSettings === 'brand-kit') return t('Library');
    if (navSettings) return t('Settings');
    if (navPage.assets && !navSettings && !navTemplatesPage) return t('Library');
    if (navPage.modelHub) return t('Model Hub');
    if (navPage.modelOverview) return t('Models');
    if (navCurrentPage === 'explore') return t('Explore');
    if (navCurrentPage === 'mcp') return 'MCP';
    if (navDesignWorkflow) return t('Design Studio');
    if (navPage.scenario || navPage.scenarioHub) return t('Workflows');
    if (navPage.specialty) return t(navPage.specialty.title);
    if (navPage.motion || navEditorActive) return t('Motion Studio');
    if (navPage.designScene) return t('Design Studio');
    if (navPage.cinemaLanding) return t('Cinema Studio');
    if (navPage.studio) {
      const modality = navPage.studio.scene.modality;
      return t(modality === 'image' ? 'Image' : modality === 'video' ? 'Video' : 'Audio');
    }
    if (navCurrentPage === 'agent') {
      if (navPage.superAgentChat) return undefined;
      if (navPage.superAgentMode === 'game') return t('Game Studio');
      if (navPage.superAgentMode === 'motion') return t('Motion Studio');
      if (navPage.superAgentMode === 'design') return t('Design Studio');
      return t('Super Agent');
    }
    return undefined;
  })();
  const isAgentOwnedHeader = navPage.superAgent && !navPage.settings && !navTemplatesPage;
  const isEditorSurface = navEditorActive || (!navSettings && !navTemplatesPage && Boolean(navPage.designScene));
  const showTopHeaderBase = !hostChrome && (!appSidebarOpen || narrow || (!isAgentOwnedHeader && !isEditorSurface));
  // Unified Option 1 navigation: persistent top bar across all desktop pages.
  // Browse pages (Explore home, Community, MCP, Skills) and standalone media generators
  // (Image, Video, Audio) keep full-bleed width; only Studios, Agent tasks, and Library
  // dock the left workspace rail directly below the top bar.
  const unifiedTopNav = !hostChrome && !narrow;
  const isMediaToolPage = !navSettings && !navPage.designScene && !navPage.specialty && !navPage.cinemaLanding
    && (Boolean(navPage.soundTab) || Boolean(navPage.studio?.scene.modality));
  const isExploreBrowseTemplateLibrary = navTemplatesPage
    && !navPage.community
    && !navPage.medium
    && !navPage.creators
    && !navPage.motion
    && !navPage.superAgent
    && !navPage.specialty
    && !navPage.designScene
    && !navPage.cinemaLanding
    && !navPage.scenario
    && !navPage.scenarioHub
    && !navPage.assets
    && !navSettings;
  const isBrowseFullWidth = isExploreBrowseTemplateLibrary
    || (!navTemplatesPage
      && ((navPage.explore && !navPage.community && !navPage.medium && !navSettings)
        || ((Boolean(navPage.modelHub) || Boolean(navPage.modelOverview)) && !navSettings)
        || navCurrentPage === 'mcp'
        || (navPage.skills && !navSettings)
        || isMediaToolPage));
  const dockWorkspaceRail = unifiedTopNav && !isBrowseFullWidth;
  const prevDockWorkspaceRailRef = useRef(dockWorkspaceRail);
  useEffect(() => {
    const wasDocked = prevDockWorkspaceRailRef.current;
    prevDockWorkspaceRailRef.current = dockWorkspaceRail;
    // Entering a Studio/workspace from a full-width page (e.g. Explore) always expands the workspace rail.
    if (!wasDocked && dockWorkspaceRail && !appSidebarOpen) {
      updateAppSidebarOpen(true);
    }
  }, [dockWorkspaceRail, appSidebarOpen, updateAppSidebarOpen]);
  const showCollapsedWorkspaceBar = dockWorkspaceRail && !appSidebarOpen;
  const showTopHeader = (showTopHeaderBase && !unifiedTopNav) || showCollapsedWorkspaceBar;

  const appNavProps: AppNavigationProps = {
    currentPage: navCurrentPage,
    activeChatId: navPage.superAgent ? navPage.superAgentChat : null,
    activeGameId: !navTemplatesPage && !navSettings && navPage.specialty?.id === 'game' ? (navPage.gameId ?? null) : null,
    destination: navTemplatesPage ? null : navPage.studio,
    soundTab: navTemplatesPage ? null : navPage.soundTab ?? null,
    specialty: navPage.specialty,
    motionActive: !navTemplatesPage && (navPage.motion || navEditorActive || (navSuperAgentActive && !navPage.superAgentChat && navPage.superAgentMode === 'motion')),
    designActive: !navTemplatesPage && (Boolean(navPage.designScene) || navDesignWorkflow || (navSuperAgentActive && !navPage.superAgentChat && navPage.superAgentMode === 'design')),
    cinemaActive: !navTemplatesPage && navPage.cinemaLanding,
    scenarioActive: !navTemplatesPage && !navSettings && !navDesignWorkflow
      ? (navPage.scenario ?? (navPage.scenarioHub ? 'hub' : null))
      : null,
    settings: navSettings,
    trackingPage: navTrackingPage,
    onNewTask: openNewAgentTask,
    onOpenAgentStart: openAgentStart,
    onSelectChat: chatId => navigatePage({ superAgent: true, superAgentChat: chatId, superAgentMode: null, settings: null, assets: false, skills: false, templates: false, template: null }),
    onOpenPage: openPage,
    onNavigate: openStudio,
    onNavigateSound: openAudioNav,
    onChooseStudio: chooseStudio,
    onOpenScenario: (id, runId) => openScenario(id, runId),
    onOpenScenarioHub: () => openScenarioHub(),
    openSettings,
    openAsset: (assetId, assetVersion) => navigatePage({ assets: true, assetId, assetVersion, templates: false }),
    onCommunity: feed => navigatePage({ explore: true, community: feed.id, medium: null, templates: false }),
    onSkill: openSkill,
    onOpenDesignScene: designScene => navigatePage({ designScene, designProject: null, templates: false, ...lastExplore.current }),
    onOpenDesignProject: (id, designScene = 'projects') => navigatePage({ designScene, designProject: id, templates: false, ...lastExplore.current }),
    onOpenMotionProject: id => { void workspace.open('projects', id); },
    onOpenGame: gameId => {
      const gameStudio = creativeStudios.find((entry): entry is TechniqueStudio => entry.id === 'game' && entry.surface === 'techniques');
      if (gameStudio) navigatePage({ specialty: gameStudio, skill: null, gameId, templates: false, ...lastExplore.current });
    },
    onOpenBrandKit: kitId => navigatePage({ settings: 'brand-kit', brandKit: kitId ?? null, assets: false, skills: false, templates: false }),
    onOpenMcp: () => openMcp(undefined, undefined, false),
    onNotify: (msg, tone = 'info') => navigationToast.showToast(msg, tone, 'feedback'),
  };

  const magi2Suppressed = hostChrome || presentation.embedded || isMagi2ModalRouteSuppressed(page, !isWorkspacePageOpen(page, false));
  const magi2SeenParam = typeof location !== 'undefined' && /[?&]od_bf_seen=/.test(location.search);
  const [magi2Activated, setMagi2Activated] = useState(!magi2Suppressed || magi2SeenParam);
  useEffect(() => {
    if ((!magi2Suppressed || magi2SeenParam) && !magi2Activated) setMagi2Activated(true);
  }, [magi2Suppressed, magi2SeenParam, magi2Activated]);

  return <AgentTasksProvider activeChatId={page.superAgent ? page.superAgentChat : null}>
    <WorkspaceChromeContext.Provider value={value}>
    <StudioToastViewport {...navigationToast} />
    <StudioConnectionToast reconnecting={reconnecting} />
    {archives.manager}
    <Dialog.Root open={sidebarOpen && narrow && editorActive} onOpenChange={setSidebarOpen}>
    <div ref={applicationRef} className="om-application" data-embedded={presentation.embedded} data-host-chrome={hostChrome} data-navigation-collapsed={navigationCollapsed}>
      <div className="om-app-shell" data-unified-nav={unifiedTopNav || undefined}>
        {unifiedTopNav && (
          <Suspense fallback={<div className="om-home-topnav-placeholder" aria-hidden="true" />}>
            <LazyHomeTopNav
              {...appNavProps}
              sidebarDocked={dockWorkspaceRail}
              sidebarOpen={dockWorkspaceRail ? appSidebarOpen : appSidebarDrawerOpen}
              onOpenSidebar={() => {
                if (dockWorkspaceRail) updateAppSidebarOpen(!appSidebarOpen);
                else setAppSidebarDrawerOpen(open => !open);
              }}
            />
          </Suspense>
        )}
        {unifiedTopNav && bfBannerVisible && (
          <BlackFridayTopBanner trackingPage={navTrackingPage} onClose={closeBfBanner} onExpire={expireBfBanner} />
        )}
        <div className="om-app-shell-body">
          {dockWorkspaceRail && (
            <div
              className="om-app-sidebar-slot"
              data-collapsed={!appSidebarOpen || undefined}
              aria-hidden={!appSidebarOpen || undefined}
              inert={!appSidebarOpen || undefined}
            >
              <AppSidebar
                {...appNavProps}
                workspaceOnly
                onPricingCheckout={markPricingCheckout}
                onCollapse={() => updateAppSidebarOpen(false)}
              />
            </div>
          )}
          {!hostChrome && (narrow || !dockWorkspaceRail) && (
            <Dialog.Root open={appSidebarDrawerOpen} onOpenChange={setAppSidebarDrawerOpen}>
              <Dialog.Portal>
                <Dialog.Backdrop className="hf-overlay-backdrop" />
                <Dialog.Popup
                  className="om-app-sidebar-drawer"
                  aria-label={t('Application navigation')}
                  onKeyDown={event => event.stopPropagation()}
                >
                  <AppSidebar
                    {...appNavProps}
                    inDrawer
                    workspaceOnly={unifiedTopNav}
                    onPricingCheckout={markPricingCheckout}
                    onCollapse={() => setAppSidebarDrawerOpen(false)}
                    onAfterNavigate={() => setAppSidebarDrawerOpen(false)}
                  />
                </Dialog.Popup>
              </Dialog.Portal>
            </Dialog.Root>
          )}
          <div className="om-app-stage">
            {!unifiedTopNav && bfBannerVisible && (
              <BlackFridayTopBanner trackingPage={navTrackingPage} onClose={closeBfBanner} onExpire={expireBfBanner} />
            )}
            <div className="om-app-stage-body">
              {!hostChrome && !showTopHeader && !unifiedTopNav && <DesktopWindowControls floating />}
              {showTopHeader && (
                <AppCollapsedTopBar
                  {...appNavProps}
                  underTopNav={unifiedTopNav}
                  sidebarCollapsed={!appSidebarOpen || narrow}
                  variant={exploreShowsHero && !unifiedTopNav ? 'overlay' : 'bar'}
                  overDarkHero={exploreShowsHero && !unifiedTopNav}
                  onExpand={() => narrow ? setAppSidebarDrawerOpen(true) : updateAppSidebarOpen(true)}
                  pageTitle={collapsedPageTitle}
                />
              )}
              <div className="motion-workspace">
      {isRoutePending && <div className="motion-route-progress" role="progressbar" aria-hidden="true" />}
      <Dialog.Portal>
        <Dialog.Backdrop className="hf-overlay-backdrop motion-sidebar-backdrop" />
        <Dialog.Popup id="om-project-navigation" className="motion-sidebar-drawer" aria-label={t('Project list')} onKeyDown={event => event.stopPropagation()}>
          <WorkspaceSidebar archives={archives} currentId={projectId} close={() => setSidebarOpen(false)} query={projectQuery} setQuery={setProjectQuery} openSettings={openSettings} openTemplates={openMotionTemplates} />
        </Dialog.Popup>
      </Dialog.Portal>
      {!narrow && editorRoute && <div id="om-project-navigation" className="om-project-navigation om-collapsible" data-collapsed={!sidebarOpen || navigationCollapsed} aria-hidden={!sidebarOpen || navigationCollapsed} inert={!sidebarOpen || navigationCollapsed}>
        <WorkspaceSidebar archives={archives} currentId={projectId} close={() => setSidebarOpen(false)} query={projectQuery} setQuery={setProjectQuery} openSettings={openSettings} openTemplates={openMotionTemplates} />
      </div>}
      <div className="motion-workspace-content" hidden={!editorRoute} aria-hidden={!editorRoute} inert={!editorRoute}>
        {visibleNotice && <ErrorNotice key={noticeKey} message={notice}
          onDismiss={() => { setDismissedNotice(noticeKey); if (workspaceNotice) workspace.clearError(); }} />}
        {children}
      </div>
      <RouteViewport
        page={page}
        projectId={projectId}
        source={source}
        fromExplore={Boolean(fromExplore)}
        fromSuperAgent={fromSuperAgent}
        hostChrome={hostChrome}
        templatesPage={templatesPage}
        connectionsOpen={connectionsOpen}
        lastExplore={lastExplore.current}
        exploreCampaign={exploreCampaign}
        motionEditorDisabled={motionEditorDisabled}
        motionTemplatesOpen={motionTemplatesOpen}
        standaloneMcp={standaloneMcp}
        visibleSettings={visibleSettings}
        showStudioBackToExplore={Boolean(showStudioBackToExplore)}
        connectionEntry={connectionEntry.current}
        studioVisit={studioVisit}
        agentHomeVisit={agentHomeVisit}
        studioDrafts={studioDrafts}
        skillBriefs={skillBriefs}
        libraryTrigger={libraryTrigger}
        openLibrary={value.openLibrary}
        openModelSettings={value.openModelSettings}
        openProviderSettings={value.openProviderSettings}
        navigatePage={navigatePage}
        openHome={openHome}
        openSettings={openSettings}
        closeSettings={closeSettings}
        openMcp={openMcp}
        openSkill={openSkill}
        closeSkills={closeSkills}
        openStudio={openStudio}
        openStudioFromPage={openStudioFromPage}
        chooseStudio={chooseStudio}
        openModelFromPage={openModelFromPage}
        openModelHub={openModelHub}
        openScenarioHub={openScenarioHub}
        openScenario={openScenario}
        openMotionEditor={openMotionEditor}
        openMotionProject={id => workspace.open('projects', id)}
        returnToExplore={returnToExplore}
        returnToSuperAgent={returnToSuperAgent}
        selectAssetRoute={selectAssetRoute}
      />
      <OverlayLayer {...overlaySharedProps} placement="in-workspace" />
      {!hostChrome && <SourceUpdateNotice anchor={sourceUpdateAnchor} onNotify={appNavProps.onNotify} />}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    </Dialog.Root>
    <OverlayLayer {...overlaySharedProps} placement="portal" />
    <MonetizationGateModal />
    {magi2Activated && (
      <OptionalModalErrorBoundary>
        <Suspense fallback={null}>
          <LazyMagi2LaunchModal trackingPage={navTrackingPage} suppressed={magi2Suppressed} />
        </Suspense>
      </OptionalModalErrorBoundary>
    )}
  </WorkspaceChromeContext.Provider>
  </AgentTasksProvider>;
}

function WorkspaceSidebar({ archives, currentId, close, expand, query, setQuery, onNavigate, openSettings, openTemplates }: {
  archives: ProjectArchiveActions; currentId?: string; close: () => void; expand?: () => void; query: string; setQuery: (query: string) => void; onNavigate?: () => void;
  openSettings: (section: SettingsSection) => void;
  openTemplates: (trigger?: HTMLElement) => void;
}) {
  const { t } = useI18n();
  const { workspace, switchingDisabled } = useWorkspaceChrome();
  const projects = workspace.projects;
  const filtered = rankSearchResults(projects, query, project => ({ id: project.id, title: project.title })).map(r => r.item);
  const loadingProjects = !workspace.status && !workspace.error && projects.length === 0;
  return <aside className="motion-sidebar" aria-label={t('Workspace navigation')}>
    <div className="motion-sidebar-brand">
      <strong className="om-subtitle">{t('Workspace')}</strong>
      {/* Collapsing the docked navigation toggles it back with the workspace menu button, so this icon-only control keeps a state-aware tooltip in both states. */}
      <Tooltip label={t(expand ? 'Open project list' : 'Close project list')} wrap><IconButton variant="ghost" type="button" className="motion-icon-button" onClick={expand ?? close} aria-expanded={!expand} aria-controls="om-project-navigation" aria-label={t(expand ? 'Open project list' : 'Close project list')} icon={<MotionIcon name="sidebar" size={16} />} /></Tooltip>
    </div>
    <div className="motion-session-heading">
      <span>{t('Projects')}</span>
      <div className="motion-session-heading-actions">
        <Tooltip label={t(archives.busy === 'import' ? 'Importing…' : 'Import projects')}>
          <IconButton variant="ghost" type="button" className="motion-icon-button" disabled={archives.locked} onClick={archives.chooseImport} aria-label={t(archives.busy === 'import' ? 'Importing…' : 'Import projects')} icon={<RemixIcon name="upload-2-line" size={16} />} />
        </Tooltip>
        <Tooltip label={t('New project')}>
          <IconButton variant="ghost" type="button" className="motion-icon-button" aria-label={t('New project')} disabled={switchingDisabled} onClick={event => {
            void trackMotion('ui_click', { page_name: 'studio', area: 'workspace', element: 'new_creation', interaction_method: event.detail === 0 ? 'keyboard' : 'pointer' });
            void workspace.create();
            onNavigate?.();
          }} icon={<MotionIcon name="plus-thin" size={20} />} />
        </Tooltip>
      </div>
    </div>
    <label data-form-field="regular" className="motion-session-search"><MotionIcon name="search" /><FieldInput appearance="embedded" type="search" value={query} onChange={event => { if (searchStarted(query, event.target.value)) trackStudioClick('project_drawer', 'project_search', currentId); setQuery(event.target.value); }} placeholder={t('Search projects…')} aria-label={t('Search projects')} /></label>
    <nav className="motion-session-list" aria-label={t('Project list')} aria-busy={loadingProjects}>
      {loadingProjects && ['75%', '55%', '65%'].map(width => <div key={width} className="motion-session pointer-events-none" data-testid="project-list-skeleton" aria-hidden="true">
        <Skeleton style={{ width, height: 'var(--motion-space-16)' }} />
      </div>)}
      {workspace.status && !filtered.length && <p className="motion-session-empty">{t(query ? 'No matching projects' : 'Create a project with your Agent to start editing.')}</p>}
      {filtered.map(project => <DisclosureRow key={project.id} className="om-project-sidebar-row" active={currentId === project.id}
        action={<ProjectArchiveMenu projectId={project.id} title={project.title} archives={archives} />}>
        <Tooltip label={project.title} wrap><Button variant="plain" aria-label={project.title} className="motion-session om-disclosure-row-label" aria-current={currentId === project.id ? 'page' : undefined}
        disabled={switchingDisabled} onClick={event => {
          if (project.id === currentId) return;
          void trackMotion('ui_click', { page_name: 'studio', area: 'workspace', element: 'open_project', interaction_method: event.detail === 0 ? 'keyboard' : 'pointer' });
          void workspace.open('projects', project.id);
          onNavigate?.();
        }}>
        <span className="motion-session-dot" aria-hidden="true" /><span><strong>{project.title}</strong></span>
      </Button></Tooltip>
      </DisclosureRow>)}
    </nav>
    <div className="motion-sidebar-footer">
      <div className="motion-sidebar-footer-actions">
        <Button variant="plain" type="button" className="om-nav-item" onClick={event => { openTemplates(event.currentTarget); onNavigate?.(); }}><RemixIcon name="movie-line" size={18} />{t('Motion templates')}</Button>
        <Button variant="plain" className="om-nav-item" type="button" aria-expanded={archives.open} data-active={archives.open || undefined} onClick={archives.showManager}><RemixIcon name="folder-open-line" size={18} />{t('All projects')}</Button>
      </div>
      <WorkspaceUtilityActions openSettings={section => { close(); openSettings(section); }} />
    </div>
  </aside>;
}

export function WorkspaceMenuButton() {
  const { t } = useI18n();
  const { toggleSidebar, sidebarOpen, navigationCollapsed, workspace } = useWorkspaceChrome();
  const visible = sidebarOpen && !navigationCollapsed;
  // Collapsing the docked navigation is a toggle, not a dismiss, so the icon-only
  // control keeps its tooltip in both states like the app-sidebar toggle.
  return <Tooltip label={t(visible ? 'Collapse project list' : 'Open project list')} wrap><IconButton variant="plain" className="motion-icon-button motion-workspace-menu" onClick={event => { if (!visible) trackStudioClick('header', 'open_project_drawer', workspace.status?.projectId, clickMethod(event)); toggleSidebar(); }} aria-expanded={visible} aria-label={t(visible ? 'Collapse project list' : 'Open project list')} icon={<MotionIcon name="sidebar" size={16} />} /></Tooltip>;
}
