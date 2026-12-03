import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { isReadyBuiltInTemplate } from '../../../shared/game-contract';
import type { ScenarioId } from '../../../shared/scenarios';
import { scenarioCover } from '../scenario/scenarioCovers';
import { ExploreGridPreview } from './ExploreGridPreview';
import { HorizontalRail } from './HorizontalRail';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { Skeleton } from '../components/ui/Skeleton';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { ModelStoryGallery, StoryCard } from './ModelStoryGallery';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import type { useMediaCatalog } from './useMediaCatalog';
import { storyModels, type ModelStory } from './exploreModelStories';
import { sceneExamples } from './sceneShowcase';
import { mediaEditorDestination, supportsScene, type StudioDestination } from './creativeStudios';
import { archivedSkillPoster } from './skillCatalog';
import { bundledGames, communityGames, coverUrl, gameApi, genreLabels, isMarketGame } from './game/gameCatalog';
import { buildGameLeaderboards, LEADERBOARD_IP_EXCLUDED } from './game/gameLeaderboardData';
import { localizedGameTitle } from './game/gameSuperAgent';

type StoryActions = {
  onNavigate: (target: StudioDestination, prompt: string) => void;
  onModel: (id: string) => void;
};

function ModelFeature({ heading, title, tone, description, action, children }: {
  heading: string; title: string; tone: string; description?: string;
  action: ReactNode; children: ReactNode;
}) {
  return <section className="om-model-feature" aria-labelledby={heading} data-tone={tone}>
    <header className="om-model-feature-copy">
      <h2 id={heading} tabIndex={-1}>{title}</h2>
      {tone === 'agent' && action}
      {description && <p>{description}</p>}
      {tone !== 'agent' && action}
    </header>
    <div className="om-model-feature-examples">{children}</div>
  </section>;
}

export const ModelCollection = memo(function ModelCollection({ story, gateway, onNavigate, onModel }: {
  story: ModelStory; gateway: ReturnType<typeof useMediaCatalog>;
} & Pick<StoryActions, 'onNavigate' | 'onModel'>) {
  const { t } = useI18n(), { openModelSettings } = useWorkspaceChrome();
  const models = storyModels(story, gateway.catalog);
  const loading = !gateway.catalog && !gateway.failed;
  const previewStory = story.wideCase ? { ...story, cases: [...story.cases, story.wideCase] } : story;
  const featured = models.find(model => supportsScene(model, story.cases[0].destination.scene))
    ?? models.find(model => story.cases.some(c => supportsScene(model, c.destination.scene)));
  const action = loading ? <Skeleton className="om-story-action-skeleton" />
    : gateway.failed ? <Button type="button" variant="secondary" className="om-button" onClick={gateway.retry}>{t('Retry loading models')}</Button>
      : featured
        ? <Button type="button" variant="ghost" size="lg" className="text-step-14" onClick={() => onModel(featured.id)}>{t('View examples')}<RemixIcon name="arrow-right-line" size={18} /></Button>
        : <Button type="button" variant="secondary" className="om-button" onClick={openModelSettings}>{t('Manage providers')}<RemixIcon name="arrow-right-line" size={16} /></Button>;
  return <ModelFeature heading={'explore-' + story.id} title={story.title} tone={story.modality} description={t(story.description)} action={action}>
    <ModelStoryGallery story={previewStory} models={models} loading={loading} onNavigate={onNavigate} brandedFallback showLabels={false} preview />
  </ModelFeature>;
});

const fallbackGameCatalog = [...communityGames, ...bundledGames.map(game => ({ ...game, cover: null }))];
const exploreGameTabs = [
  { id: 'money', label: 'Money-making games' },
  { id: 'play', label: 'For players' },
  { id: 'make', label: 'For creators' },
] as const;
const exploreGameLimit = 8;
const loadingGameCards = Array.from({ length: exploreGameLimit }, (_, index) => <CoverPlaceholder key={index} />);

export const ExploreGameTemplates = memo(function ExploreGameTemplates({ onOpenGame }: { onOpenGame: (id?: string, view?: 'templates') => void }) {
  const { t, locale } = useI18n();
  const [catalog, setCatalog] = useState<typeof fallbackGameCatalog | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (loadedRef.current) return;
    let active = true;
    void gameApi.catalog().then(({ games, templateSource }) => {
      if (active) {
        loadedRef.current = true;
        setCatalog(games.length || templateSource === 'prism' ? [...communityGames, ...games] : fallbackGameCatalog);
      }
    }).catch(() => {
      if (active) setCatalog(fallbackGameCatalog);
    });
    return () => { active = false; };
  }, []);

  const gamesByTab = useMemo(() => {
    if (!catalog) return null;
    const boards = buildGameLeaderboards(catalog);
    const gamesOn = (id: 'monetize' | 'social') =>
      (boards.find(board => board.id === id)?.entries ?? []).slice(0, exploreGameLimit).map(entry => entry.game);
    const templates = catalog.filter(game => game.source === 'template' && isMarketGame(game) && !LEADERBOARD_IP_EXCLUDED.has(game.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { money: gamesOn('monetize'), play: gamesOn('social'), make: templates.slice(0, exploreGameLimit) };
  }, [catalog]);

  return <section aria-labelledby="explore-game-templates">
    <Tabs defaultValue="money" className="om-explore-shelf">
      <header className="om-discovery-heading">
        <h2 id="explore-game-templates">{t('Game leaderboards')}</h2>
      </header>
      <HorizontalRail label="Game leaderboards" className="om-category-strip" viewportClassName="om-category-strip-viewport" plainArrows>
        <TabsList className="om-category-strip-track bg-transparent" aria-labelledby="explore-game-templates">
          {exploreGameTabs.map(tab => <Tab key={tab.id} value={tab.id} className="om-button om-filter-pill h-ctl font-medium">{t(tab.label)}</Tab>)}
        </TabsList>
      </HorizontalRail>
      {exploreGameTabs.map(tab => {
        const games = gamesByTab?.[tab.id];
        return <TabPanel key={tab.id} value={tab.id} className="om-route-surface" aria-busy={!games}>
          {games?.length === 0 && <p className="om-muted">{t('No games yet')}</p>}
          <ExploreGridPreview sectionLabel="Game templates" className="om-explore-cover-preview" onViewAll={() => onOpenGame(undefined, 'templates')}
            cards={games?.map((game, index) => (
              <StoryCard key={game.id} title={localizedGameTitle(game, locale)} labels={[t(genreLabels[game.genre])]}
                featureLabel={!game.multiplayer && isReadyBuiltInTemplate(game) ? '1-Click Remix' : undefined}
                poster={coverUrl(game) ?? ''} rank={index < 3 ? index + 1 : undefined} coverCaption tryGame
                onClick={() => onOpenGame(game.id)} />
            )) ?? loadingGameCards} />
        </TabPanel>;
      })}
    </Tabs>
  </section>;
});

export const ClaudeStories = memo(function ClaudeStories({ onConnect, onSkill, onNavigate, onStartScenario }: {
  onConnect: () => void;
  onSkill: (id: string) => void;
  onNavigate: StoryActions['onNavigate'];
  onStartScenario: (id: ScenarioId) => void;
}) {
  const { t } = useI18n();
  const cameraExample = sceneExamples['video-camera-control'][0];
  const examples = [
    {
      title: 'From an idea to an editable film',
      studio: 'Motion Studio',
      poster: archivedSkillPoster('premium-halo'),
      action: 'Use Skill',
      open: () => onSkill('openmotion-premium-halo'),
    },
    {
      title: 'Direct camera movement in video',
      studio: 'Cinema Studio',
      poster: cameraExample.poster,
      action: 'Use prompt',
      open: () => onNavigate(mediaEditorDestination('video-camera-control'), t(cameraExample.prompt)),
    },
    {
      title: 'Run the Black Friday campaign workflow',
      studio: 'Workflows',
      poster: scenarioCover('black-friday'),
      action: 'Start workflow',
      open: () => onStartScenario('black-friday'),
    },
    {
      title: 'Growth reverse-engineering',
      studio: 'Marketing Studio',
      poster: archivedSkillPoster('growth-teardown'),
      action: 'Use Skill',
      open: () => onSkill('openmotion-growth-teardown'),
    },
  ];
  return <ModelFeature heading="explore-claude" title="Claude Fable 5.2" tone="agent"
    action={<Button type="button" variant="primary" size="lg" data-tone="brand" className="max-w-full rounded-xl" onClick={onConnect}><RemixIcon name="plug-line" size={16} />{t('Connect OpenDesign MCP')}</Button>}>
    {examples.map(({ title, studio, poster, action, open }) => (
      <StoryCard key={title} title={title} labels={[t('Claude Code'), t(studio)]}
        poster={poster} coverCaption coverAction={t(action)} onClick={open} />
    ))}
  </ModelFeature>;
});
