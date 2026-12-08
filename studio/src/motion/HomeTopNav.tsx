import { Button } from 'open-design-ui/button';
import { creativeStudios, type CreativeStudio, type MediaStudio } from '../../../shared/studio-catalog';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import { brand } from '../../../packages/design-system/index.js';
import { useI18n } from '../i18n/I18n';
import { DesktopWindowControls, useEffectiveStudioContext, type AppNavigationProps } from './AppSidebar';
import { useOptionalAgentTasks } from '../super-agent/AgentTasksContext';
import { ApplicationAccountMenu } from './ApplicationChrome';
import { CommunityLink } from './CommunityLink';
import { mediaEditorDestination, studioScenes, type StudioScene } from './creativeStudios';
import { send, slugField } from './reporting';
import { GitHubLink } from './GitHubLink';
import { useLocation } from 'react-router';
import { HOME_COMMUNITY_PATH } from './homeRoutes';
import { writeWorkspaceHistory } from '../utils/workspaceHistory';
import { workspacePageHref } from './workspacePageRouting';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import { WorkspaceSearchTrigger } from './WorkspaceSearchTrigger';
import './homeLanding.css';

/**
 * The Community path. Built from the Explore link so it keeps what every workspace link keeps (embedding
 * parameters, the open project, session and project hash), with Explore filters cleared and the path swapped for Community.
 */
function communityTarget() {
  const explore = new URL(workspacePageHref(window.location.href, { explore: true, community: null, medium: null }), window.location.origin);
  explore.pathname = HOME_COMMUNITY_PATH;
  return explore.pathname + explore.search + explore.hash;
}

/** Studios shown on the global top bar, in this order. */
const PRIMARY_STUDIOS = ['game', 'motion', 'design'] as const;

/**
 * Persistent global horizontal navigation bar across Explore, Studios, media editors, Community, and MCP.
 * Left sidebar toggle opens the workspace drawer on full-bleed browse pages, or toggles the docked
 * workspace utility rail (New task · Library · Tasks) inside Studios and workspaces.
 */
export function HomeTopNav({
  currentPage,
  activeChatId,
  activeGameId,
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
  onSelectChat,
  onOpenPage,
  onChooseStudio,
  onNavigate,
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
}: AppNavigationProps & {
  onOpenSidebar?: () => void;
  sidebarDocked?: boolean;
  sidebarOpen?: boolean;
}) {
  const { t } = useI18n();
  const { openAssets, assetsOpen } = useWorkspaceChrome();
  const agentTasks = useOptionalAgentTasks();
  const pathname = useLocation().pathname.replace(/\/$/, '');
  const isOnCommunity = pathname === HOME_COMMUNITY_PATH;
  const onMcp = currentPage === 'mcp' || pathname.startsWith('/mcp-setup');
  const onSkills = pathname.startsWith('/skills');
  const studioById = new Map<string, CreativeStudio>(creativeStudios.map(studio => [studio.id, studio]));
  const primary = PRIMARY_STUDIOS.map(id => studioById.get(id)).filter((studio): studio is CreativeStudio => Boolean(studio));
  const audioStudio = creativeStudios.find((studio): studio is MediaStudio => studio.surface === 'media' && studio.primaryModality === 'audio');
  const imageScene = studioScenes.find(scene => scene.id === 'text-to-image');
  const videoScene = studioScenes.find(scene => scene.id === 'text-to-video');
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

  const isStudioActive = (studio: CreativeStudio) => {
    if (studio.id === 'game') return activeStudioContext === 'game' || Boolean(activeGameId && specialty?.id === 'game');
    if (studio.id === 'motion') return activeStudioContext === 'motion';
    if (studio.id === 'design') return activeStudioContext === 'design';
    if (studio.id === 'cinema') return Boolean(cinemaActive);
    if (studio.id === 'ads') return Boolean(scenarioActive);
    return (studio.id === destination?.studio.id && !destination?.landing && !destination?.mediaTab) || studio.id === specialty?.id;
  };
  const anyPrimaryStudioActive = primary.some(isStudioActive);
  const onAudio = Boolean(soundTab) || destination?.scene.modality === 'audio';
  const onImage = !onAudio && !anyPrimaryStudioActive && !settings && !assetsOpen && destination?.scene.modality === 'image';
  const onVideo = !onAudio && !anyPrimaryStudioActive && !settings && !assetsOpen && (destination?.scene.modality === 'video' || Boolean(cinemaActive));
  const onExplore = currentPage === 'explore' && !isOnCommunity && !onMcp && !onSkills && !onImage && !onVideo && !onAudio && !anyPrimaryStudioActive && !assetsOpen && !settings;

  // Like the sidebar: re-entering the current modality keeps its scene and model; another modality starts on its first scene.
  const openMedia = (scene: StudioScene) => onNavigate(destination?.landing && destination.scene.modality === scene.modality
    ? mediaEditorDestination(destination.scene, destination.model)
    : mediaEditorDestination(scene));
  // Same events as the sidebar, tagged nav_layout=top so the two layouts can be compared.
  const click = (element: 'nav_explore' | 'nav_studio' | 'nav_media' | 'nav_mcp' | 'nav_more', navTarget: string, inOverflow = false, studioId?: string) =>
    send('ui_click', { page_name: trackingPage, area: 'creative_nav', element, nav_layout: 'top', in_overflow: inOverflow, ...slugField('nav_target', navTarget), ...slugField('studio_id', studioId) });
  const chooseStudio = (studio: CreativeStudio, inOverflow = false) => {
    click('nav_studio', studio.id, inOverflow, studio.id);
    onChooseStudio(studio);
  };
  return (
    <header className="om-home-topnav" aria-label={t('Home navigation')}>
      <Button variant="plain" type="button" className="om-nav-item om-home-topnav-brand" aria-label={brand.editorName} onClick={() => { click('nav_explore', 'explore'); onOpenPage('explore'); }}>
        <BrandLogo variant="editor" compact />
      </Button>
      <nav className="om-home-topnav-links" aria-label={t('Home navigation')}>
        <Button variant="plain" type="button" className="om-home-topnav-link" aria-current={onExplore ? 'page' : undefined} onClick={() => { click('nav_explore', 'explore'); onOpenPage('explore'); }}>
          {t('Explore')}
        </Button>
        <span className="om-home-topnav-divider" aria-hidden="true" />
        {primary.map(studio => (
          <Button
            key={studio.id}
            variant="plain"
            type="button"
            className="om-home-topnav-link"
            data-studio={studio.id}
            aria-current={isStudioActive(studio) ? 'page' : undefined}
            onClick={() => chooseStudio(studio)}
          >
            {t(studio.title)}
          </Button>
        ))}
        <span className="om-home-topnav-divider" aria-hidden="true" />
        {imageScene && (
          <Button variant="plain" type="button" className="om-home-topnav-link" aria-current={onImage ? 'page' : undefined} onClick={() => { click('nav_media', 'image'); openMedia(imageScene); }}>
            {t('Image')}
          </Button>
        )}
        {videoScene && (
          <Button variant="plain" type="button" className="om-home-topnav-link" aria-current={onVideo ? 'page' : undefined} onClick={() => { click('nav_media', 'video'); openMedia(videoScene); }}>
            {t('Video')}
          </Button>
        )}
        {audioStudio && (
          <Button variant="plain" type="button" className="om-home-topnav-link" aria-current={onAudio ? 'page' : undefined} onClick={() => { click('nav_media', 'audio'); onChooseStudio(audioStudio, 'audio'); }}>
            {t('Audio')}
          </Button>
        )}
        <span className="om-home-topnav-divider" aria-hidden="true" />
        <Button variant="plain" type="button" className="om-home-topnav-link" aria-current={isOnCommunity ? 'page' : undefined} onClick={() => { click('nav_more', 'community'); writeWorkspaceHistory(communityTarget()); }}>
          {t('Community', undefined, 'home nav')}
        </Button>
        <Button variant="plain" type="button" className="om-home-topnav-link" aria-current={onMcp ? 'page' : undefined} onClick={() => { click('nav_mcp', 'mcp'); onOpenPage('mcp'); }}>
          MCP
        </Button>
      </nav>
      <div className="om-home-topnav-actions">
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
        <CommunityLink />
        <GitHubLink />
        <ApplicationAccountMenu variant="header" settings={settings} openSettings={openSettings} trackingPage={trackingPage} />
        <DesktopWindowControls />
      </div>
    </header>
  );
}
