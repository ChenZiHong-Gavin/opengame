import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { blackFridayTemplates } from '../../../shared/black-friday-collection';
import type { GalleryTemplate } from '../../../shared/catalog';
import { designScenarios, isDesignScenario } from '../../../shared/design-project';
import { gameGenres, type GameCard } from '../../../shared/game-contract';
import { gameGenreTag, gameTagLabel, gameTags } from '../../../shared/game-tags';
import type { Modality } from '../../../shared/gateway';
import type { SuperAgentDesignModuleId, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { Select } from '../components/ui/Select';
import { Skeleton } from '../components/ui/Skeleton';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { VideoFrameThumbnail } from '../components/ui/VideoFrameThumbnail';
import { gameSharePlayCounts } from '../components/webPublishStats';
import { ScaledPreviewThumb } from '../design/ScaledPreviewThumb';
import { useI18n } from '../i18n/I18n';
import { useNearViewport } from '../hooks/useNearViewport';
import { AssetHoverVideo } from '../motion/AssetHoverVideo';
import { HorizontalRail } from '../motion/HorizontalRail';
import { GameModeIcon } from '../../../packages/design-system/react/GameModeIcon';
import { GamepadIcon } from '../icons/GamepadIcon';
import { RemixIcon } from '../icons/RemixIcons';
import { groupBrandSeries, rankDiscoverySeries } from '../motion/brandStoryData';
import { cinemaTemplates } from '../motion/cinemaTemplates';
import { gptImageStory, seedanceStory } from '../motion/exploreModelStories';
import { GameCommunityFeed } from '../motion/game/GameCommunityFeed';
import { startDirectAccountSignIn } from '../motion/directSignIn';
import { GameAssets3D } from '../motion/game/GameAssets3D';
import { ChipRail } from '../motion/game/ChipRail';
import { DesignModuleDeck } from './DesignModuleDeck';
import { MotionSceneDeck, MOTION_SCENES, type MotionSceneId } from './MotionSceneDeck';
import { reportCreativeClick } from '../motion/exploreTracking';
import { clearCommunityTabRequest, consumeCommunityTabRequest, hasUnseenCommunityItems } from '../motion/game/gameCommunityFeedData';
import { getMotionSignedIn } from '../motion/trackingContext';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { GameLeaderboards } from '../motion/game/GameLeaderboards';
import {
  isExternalEmbedRemixBlocked,
  useExternalPlayableGames,
  warmExternalGameOrigins,
} from '../motion/game/externalPlayableGames';
import { remixTemplateFor, requestRemixPanelOpen } from '../motion/game/gameSkins';
import { GameSkinStrip } from './GameRemixPanel';
import { GameMasonry, interleavePortrait } from '../motion/game/GameMasonry';
import {
  bundledGames,
  communityGames,
  coverUrl,
  formatPlays,
  gameApi,
  genreCovers,
  genreFigures,
  genreLabels,
  isMarketGame,
  isTopEarningGame,
  prefetchGameFrameUrl,
} from '../motion/game/gameCatalog';
import {
  localizedGameTitle,
  toGameResourceAttachment,
} from '../motion/game/gameSuperAgent';
import {
  buildGameSearchCreatePrompt,
  popularGameSearchTopics,
  searchGamesWithFallback,
} from '../motion/game/gameSearch';
import { GameSearchRecovery } from '../motion/game/GameSearchRecovery';
import { findRemixSource, gameStatusBadge } from '../motion/game/gameStatusBadge';
import {
  GAME_SEARCH_SETTLE_MS,
  isReportableGameSearchQuery,
  reportGameClick,
  reportGameSearch,
  reportGameRemixClick,
  type LeaderboardOrigin,
} from '../motion/game/gameTracking';

import { newTrackingId, optionId as optionFilter } from '../motion/reporting';
import { gamePreviewUrl } from '../motion/game/gamePreviewUrl';
import moneyBallMatchArt from '../../../templates/games/ball-match/cover.webp';
import moneyBlockBlastArt from '../motion/game/hero-art/money-block-blast.webp';
import moneyCatchFishArt from '../../../templates/games/catch-fish/cover.webp';
import moneyCatchGooseArt from '../motion/game/hero-art/money-catch-goose-3d.webp';
import moneyCatchPiggyArt from '../../../templates/games/catch-piggy/cover.webp';
import moneyScrewPuzzleArt from '../motion/game/hero-art/money-screw-puzzle.webp';
import moneySnowDashArt from '../../../templates/games/snow-dash-runner/cover.webp';
import moneyTileStackArt from '../motion/game/hero-art/money-tile-stack.webp';
import lunarRef from '../motion/scene-art/apollo-11.jpg';
import speakerRoomRef from '../motion/scene-art/speaker-room.webp';
import speakerStudioRef from '../motion/scene-art/speaker-studio.webp';
import { sceneExamples } from '../motion/sceneShowcase';
import { motionSkills, skillCategories, type MotionSkill, type SkillCategory } from '../motion/skillCatalog';
import { templateCollectionFacets, templatesInCollection, type TemplateCollection } from '../motion/templateCollections';
import { aiTechnologyIndustry, purposeOrder } from '../motion/templateDiscoveryTaxonomy';
import { useCoveredTemplates } from '../motion/useCoveredTemplates';
import {
  canChoosePlayableAd,
  designScenarioOptionsPatch,
  RESEARCH_FORMAT_CHOICES,
  visualizationOptionsPatch,
  VIZ_TYPE_CHOICES,
  type ImageDesignScene,
  type ModeComposerOptions,
  type ResearchDeliverableFormat,
  type VisualizationType,
} from './ModeComposerControls';
import { resourceDisplaySubtitle, resourceDisplayTitle, resourceIcon, resourceKey, type ResourceCategoryTab } from './ResourcePickerDialog';
import { fetchWorkspaceResources } from './superAgentClient';
import { PublishTargets } from './PublishTargets';

function preconnectGame(game: GameCard) {
  if (game.external?.embeddable) {
    warmExternalGameOrigins(game.external.url, { includeGameSubdomain: true });
    return;
  }
  if (!game.external && game.source !== 'mine' && game.id) {
    prefetchGameFrameUrl(game.id, { warm: false });
  }
}

export type SuperAgentCreationModeId = 'coding' | 'design' | 'research' | 'visualization' | 'game' | 'website' | 'motion' | 'deck' | 'document' | 'image' | 'media' | 'audio';

export type CuratedReferenceImage = {
  url: string;
  filename: string;
  title: string;
  fallbackUrl?: string;
};

export type PickPromptMeta = {
  optionsPatch?: Partial<ModeComposerOptions>;
  referenceImage?: CuratedReferenceImage | null;
  autoSend?: boolean;
  clearGameAttachments?: boolean;
};

export type SuperAgentModeSpec = {
  id: SuperAgentCreationModeId;
  tone: 'coding' | 'agent' | 'image' | 'video' | 'audio';
  icon: string;
  label: string;
  title: string;
  subtitle?: string;
  placeholder: string;
  defaultPrompt: string;
  pickerCategory: ResourceCategoryTab;
  quickIdeas: readonly { title: string; prompt: string; optionsPatch?: Partial<ModeComposerOptions> }[];
};

export const SUPER_AGENT_MODES: readonly SuperAgentModeSpec[] = [
  {
    id: 'design',
    tone: 'image',
    icon: 'palette-line',
    label: 'Design Studio',
    title: 'Design anything, from visuals to live HTML',
    subtitle: 'Switch between HTML Design Studio modules and AI Image design below, attach templates or Brand Kits, and describe what you want to create.',
    placeholder: 'Describe the website, mobile app, slide deck, or visual artwork you want to design…',
    defaultPrompt: 'Design a modern interactive website prototype with a bold hero, interactive feature tabs, pricing toggle, and responsive mobile layout, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'AI product landing page', prompt: 'Build a responsive AI product landing page with interactive feature switcher, pricing toggle, and customer proof.' },
      { title: 'Mobile app prototype', prompt: 'Design a mobile app prototype in a 390x844 phone viewport with bottom tab navigation and smooth transitions.' },
      { title: 'Investor pitch deck', prompt: 'Create an 8-slide investor pitch deck covering problem, solution, traction KPIs, and roadmap with speaker notes.' },
    ],
  },
  {
    id: 'coding',
    tone: 'coding',
    icon: 'code-s-slash-line',
    label: 'Coding',
    title: 'Code, debug & ship',
    subtitle: 'Pure coding workspace for inspecting repositories, editing files, running shell commands, and reviewing diffs.',
    placeholder: 'Ask your coding agent to inspect files, fix a bug, refactor, or run tests…',
    defaultPrompt: 'Inspect the working directory, run git status or check the files present, and summarize the structure.',
    pickerCategory: 'all',
    quickIdeas: [
      { title: 'Inspect repo & architecture', prompt: 'Inspect the repository structure and explain the main modules and entry points.' },
      { title: 'Debug & fix an issue', prompt: 'Reproduce and diagnose the bug, apply a minimal clean fix, and verify with tests.' },
      { title: 'Write & run tests', prompt: 'Add focused unit tests for the changed behavior and run the test suite to verify everything passes.' },
      { title: 'Refactor & review diff', prompt: 'Refactor the duplicated logic into a small clean helper, then review the git diff.' },
    ],
  },
  {
    id: 'research',
    tone: 'agent',
    icon: 'book-open-line',
    label: 'Research',
    title: 'Investigate deeply, present clearly',
    subtitle: 'Synthesize sources into visual reports, decision rooms, or research decks with cited charts and structured tables.',
    placeholder: 'Describe the topic, market, paper, or comparison you want to research…',
    defaultPrompt: 'Research the 2026 enterprise AI agent platform landscape with cited market figures, architecture comparisons, and risk tradeoffs, then build an interactive Visual Report in Design Studio and open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      {
        title: 'Market landscape report',
        prompt: 'Compare the top 6 AI coding and agent platforms on pricing, architecture, latency, and enterprise governance in a Visual Report.',
        optionsPatch: { researchFormat: 'report', researchDepth: 'deep', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Technical architecture decision room',
        prompt: 'Build an interactive Decision Room comparing local-first SQLite sync engines versus cloud Postgres architectures with an evidence ledger and tradeoff matrix.',
        optionsPatch: { researchFormat: 'decision-room', researchDepth: 'deep', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Executive research deck',
        prompt: 'Synthesize recent multimodal reasoning benchmarks into an 8-slide Research Deck with comparative charts and speaker notes.',
        optionsPatch: { researchFormat: 'deck', researchDepth: 'balanced', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Policy & competitive briefing memo',
        prompt: 'Write a concise two-page Briefing Memo analyzing regulatory shifts and competitive responses for executive leadership.',
        optionsPatch: { researchFormat: 'memo', researchDepth: 'quick', researchVisuals: false, researchCitations: true },
      },
    ],
  },
  {
    id: 'visualization',
    tone: 'coding',
    icon: 'bar-chart-box-line',
    label: 'Visualization',
    title: 'Turn data into interactive visuals',
    subtitle: 'Pick a chart, KPI dashboard, editorial infographic, or 3D WebGL scene below and attach live templates or Design Skills.',
    placeholder: 'Describe the dataset, chart type, metrics, or visual story you want to build…',
    defaultPrompt: 'Build an interactive KPI and cohort analytics visualization backed by data.json with responsive D3/SVG charts, hover tooltips, filter controls, and theme parity, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      {
        title: 'Live SaaS telemetry cockpit',
        prompt: 'Build an interactive KPI Dashboard powered by data.json with revenue trends, cohort retention curves, and regional drilldowns.',
        optionsPatch: { ...visualizationOptionsPatch('dashboard'), vizStyle: 'dark-terminal' },
      },
      {
        title: 'Interactive D3 chart story',
        prompt: 'Design an editorial multi-series D3 chart with annotations, hover scrubbing, logarithmic scale toggle, and source footnotes.',
        optionsPatch: { ...visualizationOptionsPatch('chart'), vizStyle: 'editorial' },
      },
      {
        title: 'System architecture & flow map',
        prompt: 'Create an interactive node-and-edge knowledge architecture diagram with clickable subsystems, dataflow highlighting, and search filter.',
        optionsPatch: { ...visualizationOptionsPatch('diagram'), vizStyle: 'minimal' },
      },
      {
        title: '3D spatial & WebGL data field',
        prompt: 'Author an interactive WebGL2 3D point-cloud visualization with orbit camera controls, category color filtering, and fluid point transitions.',
        optionsPatch: { ...visualizationOptionsPatch('webgl'), vizStyle: 'dark-terminal' },
      },
    ],
  },
  {
    id: 'website',
    tone: 'agent',
    icon: 'layout-line',
    label: 'Website & App',
    title: 'Your idea, live on the web',
    subtitle: 'Pick a Design Studio template or Brand Kit below to attach as context, then describe what you want to build.',
    placeholder: 'Describe the website, dashboard, or mobile app you want to build…',
    defaultPrompt: 'Design a modern interactive website prototype with a bold hero, interactive feature tabs, pricing toggle, and responsive mobile layout, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'AI product landing page', prompt: 'Build a responsive AI product landing page with interactive feature switcher, pricing toggle, and customer proof.' },
      { title: 'Interactive SaaS dashboard', prompt: 'Create a live analytics dashboard with KPI cards, interactive filters, and trend charts.' },
      { title: 'Mobile app prototype', prompt: 'Design a mobile app prototype in a 390x844 phone viewport with bottom tab navigation and smooth transitions.' },
    ],
  },
  {
    id: 'motion',
    tone: 'video',
    icon: 'movie-line',
    label: 'Motion Video',
    title: 'Direct an editable Motion film',
    subtitle: 'Select Motion Studio templates, Skills, or Brand Kits to feed into Super Agent and generate editable HyperFrames timelines.',
    placeholder: 'Describe the motion video you want to create…',
    defaultPrompt: 'Create an editable 15-second Motion Studio product launch video using HyperFrames HTML and GSAP timelines with bold kinetic typography and smooth transitions, then open it in the Artifact Viewer.',
    pickerCategory: 'motion-template',
    quickIdeas: [
      { title: '15s product launch reel', prompt: 'Create a 15-second product launch video with bold kinetic typography, feature callouts, and a crisp logo outro.' },
      { title: 'Website to launch video', prompt: 'Turn a product story into a fast-paced 20-second launch film with UI screen choreography.' },
      { title: 'Brand commercial intro', prompt: 'Design a sleek 12-second brand commercial opener with bold kinetic typography and crisp geometric transitions.' },
    ],
  },
  {
    id: 'deck',
    tone: 'audio',
    icon: 'slideshow-line',
    label: 'Slides & Docs',
    title: 'Make a deck. Tell it clearly.',
    subtitle: 'Choose a Design Studio presentation or document template to attach, and export to PDF or PPTX anytime.',
    placeholder: 'Describe your presentation or document topic…',
    defaultPrompt: 'Create a clean 8-slide investor pitch deck in Design Studio with speaker notes, KPI visualizations, and keyboard slide navigation, then present it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'Investor pitch deck', prompt: 'Create an 8-slide investor pitch deck covering problem, solution, traction KPIs, and roadmap with speaker notes.' },
      { title: 'Quarterly business review', prompt: 'Build a quarterly performance deck with metric comparisons, key milestones, and next-quarter priorities.' },
      { title: 'Competitor landscape report', prompt: 'Draft a structured competitor analysis report with positioning matrix and executive summary.' },
    ],
  },
  {
    id: 'game',
    tone: 'agent',
    icon: 'gamepad-line',
    label: 'Game Studio',
    title: 'Build games. Turn play into pay.',
    placeholder: 'Describe the game you want to make',
    defaultPrompt: 'Build a playable retro neon arcade space-shooter game in HTML5 Canvas with keyboard and mouse controls, score & wave HUD, particle explosions, and a restart button. Preview it in the Artifact Viewer.',
    pickerCategory: 'projects',
    quickIdeas: [],
  },
  {
    id: 'image',
    tone: 'image',
    icon: 'image-line',
    label: 'Image Artwork',
    title: 'Generate or remix visual assets',
    subtitle: 'Start from curated Image Studio cases, or attach your own workspace assets and Brand Kits as visual references.',
    placeholder: 'Describe the image artwork or reference edit you want to generate…',
    defaultPrompt: 'Check my configured image models and generate a cinematic product hero illustration in the workspace asset library, inspect the result, and display it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Cinematic product hero', prompt: 'Generate a studio-lit matte ceramic wireless speaker hero visual with warm rim lighting on a dark slate surface.', optionsPatch: { imageScene: 'text-to-image' } },
      { title: 'Character concept sheet', prompt: 'Create a consistent character concept illustration in 16:9 widescreen framing.', optionsPatch: { imageScene: 'text-to-image' } },
      { title: 'Editorial poster artwork', prompt: 'Design a bold editorial campaign visual with dramatic lighting and clean composition.', optionsPatch: { imageScene: 'text-to-image' } },
    ],
  },
  {
    id: 'media',
    tone: 'video',
    icon: 'clapperboard-line',
    label: 'Cinema Video',
    title: 'Direct cinema shots',
    subtitle: 'Choose a Cinema Studio shot template or Seedance scene to seed your prompt, or switch to Motion graphics anytime.',
    placeholder: 'Describe the cinema video shot, camera motion, and lighting you want to generate…',
    defaultPrompt: 'Inspect my configured video models and help me generate a short cinematic shot in workspace assets, then show it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Cinematic B-roll shot', prompt: 'Generate a 5-second cinematic slow push-in shot of a sunlit minimalist courtyard with drifting leaf shadows.' },
      { title: 'Product slow-motion reveal', prompt: 'Direct a 5-second studio macro slow-motion product reveal with dramatic rim lighting.' },
      { title: 'Multi-shot story sequence', prompt: 'Create a 3-shot cinematic sequence with matching lighting and smooth camera push-in.' },
    ],
  },
  {
    id: 'audio',
    tone: 'audio',
    icon: 'music-2-line',
    label: 'Audio & Sound',
    title: 'Create sound & audio',
    subtitle: 'Compose original soundtracks, studio voiceovers, podcast intros, or crisp sound effects into workspace assets.',
    placeholder: 'Describe the soundtrack, voiceover, podcast, or sound effect you want to create…',
    defaultPrompt: 'Inspect my configured audio models and help me compose a 30-second product launch soundtrack or narration in workspace assets, then preview it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Product launch soundtrack', prompt: 'Compose an upbeat 30-second electronic product launch soundtrack with a clean build-up and crisp finale.', optionsPatch: { audioType: 'music', audioModelId: 'auto' } },
      { title: 'Warm narration voiceover', prompt: 'Every idea deserves to be seen. This is where our story begins.', optionsPatch: { audioType: 'voiceover', audioModelId: 'auto' } },
      { title: 'UI & transition sound effects', prompt: 'Create a soft two-note notification chime with a light airy tail for a UI transition.', optionsPatch: { audioType: 'sfx', audioModelId: 'auto' } },
    ],
  },
];

const DESIGN_MODULE_QUICK_IDEAS: Record<SuperAgentDesignModuleId, readonly { title: string; prompt: string; optionsPatch?: Partial<ModeComposerOptions> }[]> = {
  prototype: [
    { title: 'AI product landing page', prompt: 'Build a responsive AI product landing page with interactive feature switcher, pricing toggle, and customer proof.' },
    { title: 'Interactive SaaS dashboard', prompt: 'Create a live analytics dashboard with KPI cards, interactive filters, and trend charts.' },
    { title: 'Editorial studio showcase', prompt: 'Design a kinetic editorial agency portfolio website with bold typography and interactive project previews.' },
  ],
  'mobile-app': [
    { title: 'Fitness coaching app', prompt: 'Prototype a mobile fitness coaching app covering goal setup, weekly plans, workout check-ins and progress review.' },
    { title: 'Personal finance wallet', prompt: 'Design an iOS personal finance app with account balance, recent transactions, budget rings and quick transfer.' },
    { title: 'Travel itinerary companion', prompt: 'Create a mobile travel companion app with itinerary timeline, boarding pass card and offline city tips.' },
  ],
  deck: [
    { title: 'Investor pitch deck', prompt: 'Create an 8-slide investor pitch deck covering problem, solution, traction KPIs, and roadmap with speaker notes.' },
    { title: 'Quarterly business review', prompt: 'Build a quarterly performance deck with metric comparisons, key milestones, and next-quarter priorities.' },
    { title: 'Product launch keynote', prompt: 'Design a clean 10-slide keynote presentation announcing a new hardware & AI product with bold visual slides.' },
  ],
  document: [
    { title: 'One-page designer resume', prompt: 'Draft a one-page resume for a senior product designer with summary, experience, skills and selected work.' },
    { title: 'Quarterly finance report', prompt: 'Write a two-page quarterly finance report with KPIs, charts and commentary.' },
    { title: 'Competitor landscape brief', prompt: 'Draft a structured competitor analysis report with positioning matrix and executive summary.' },
  ],
  'web-clone': [
    { title: 'Clone a SaaS home page', prompt: 'Rebuild a modern developer-tool landing page as clean, responsive, editable HTML with interactive tabs.' },
    { title: 'Rebuild an editorial blog', prompt: 'Recreate an editorial publication homepage with featured stories, reading list, and dark/light theme.' },
    { title: 'Responsive pricing page clone', prompt: 'Rebuild a multi-tier pricing page with billing toggle, feature comparison table, and FAQ accordion.' },
  ],
  'live-artifact': [
    { title: 'Live sales KPI dashboard', prompt: 'Create a live sales dashboard driven by data.json with KPIs, a trend chart and a top-accounts table.' },
    { title: 'Real-time metrics board', prompt: 'Build an operational telemetry dashboard backed by data.json with live filter chips and status breakdown.' },
    { title: 'Interactive cohort explorer', prompt: 'Design a retention cohort analysis viewer powered by data.json with date-range and segment controls.' },
  ],
  webgl: [
    { title: 'Reactive particle hero', prompt: 'Build a WebGL2 hero with a flowing particle field that reacts to the pointer and scroll.' },
    { title: 'Interactive 3D product stage', prompt: 'Create a WebGL2 interactive 3D showcase with smooth camera orbit, studio lighting, and material presets.' },
    { title: 'Fluid shader background', prompt: 'Author an interactive GLSL shader canvas with live color palette controls and pointer ripples.' },
  ],
  image: [
    { title: 'Cinematic product hero', prompt: 'Generate a studio-lit matte ceramic wireless speaker hero visual with warm rim lighting on a dark slate surface.', optionsPatch: { imageScene: 'text-to-image' } },
    { title: 'Editorial poster artwork', prompt: 'Design a bold editorial campaign visual with dramatic lighting and clean composition.', optionsPatch: { imageScene: 'text-to-image' } },
    { title: 'Brand campaign visual', prompt: 'Create a cohesive key visual artwork tailored for social launch banners and product thumbnails.', optionsPatch: { imageScene: 'text-to-image' } },
  ],
};

const RESEARCH_SKILL_IDS = new Set([
  'research-decision-room',
  'data-report',
  'doc-kami-parchment',
  'article-magazine',
  'writing-guidelines',
  'design-brief',
  'frontend-slides',
  'deck-swiss-international',
]);

const VIZ_SKILL_IDS = new Set([
  'd3-visualization',
  'frame-data-chart-nyt',
  'frame-flowchart-sticky',
  'hand-drawn-diagrams',
  'data-report',
  'algorithmic-art',
]);

function resourceSearchHaystack(item: SuperAgentResourceAttachment): string {
  return [item.id, item.title, item.subtitle, ...(item.tags ?? [])].filter(Boolean).join(' ');
}

function isResearchReportTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'document';
}

function isResearchBoardTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'live-artifact' || /decision|matrix|orbit-|pm-spec|visualizer|codex|brief/i.test(item.id);
}

function isResearchDeckTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'deck'
    && /report|graph|blueprint|swiss|editorial|academic|pitch|weekly|research/i.test(resourceSearchHaystack(item));
}

function isResearchTemplate(item: SuperAgentResourceAttachment): boolean {
  return isResearchReportTemplate(item) || isResearchBoardTemplate(item) || isResearchDeckTemplate(item);
}

function researchFormatToFilter(format: ResearchDeliverableFormat): string {
  if (format === 'decision-room') return 'boards';
  if (format === 'deck') return 'decks';
  return 'reports';
}

function isVizDashboardTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'live-artifact'
    || /dashboard|trading|telemetry|analytics|metrics|matrix/i.test(resourceSearchHaystack(item));
}

function isVizChartOrDiagramTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'live-artifact'
    || /chart|sparkline|graph|d3|data-report|finance-report|pentagram|diagram|blueprint|visualizer|map|flow|orbit|codex|architecture/i.test(resourceSearchHaystack(item));
}

function isVizInfographicTemplate(item: SuperAgentResourceAttachment): boolean {
  return (item.scenario === 'document' && /data|finance|article|critique|eguide/i.test(item.id))
    || /infographic|bauhaus|broadside|cobalt/i.test(resourceSearchHaystack(item));
}

function isVizTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'webgl'
    || isVizDashboardTemplate(item)
    || isVizChartOrDiagramTemplate(item)
    || isVizInfographicTemplate(item);
}

/**
 * Game Studio hero themes, picked by the hero's mode switch: "money" is the money-making game
 * (playable ad) option turned on, "epic" turned off. Each theme has its own headline and cover layout; the template list below always shows every template.
 */
export type GameHeroTheme = 'money' | 'epic';
export const GAME_HERO_TITLES: Record<GameHeroTheme, string> = {
  money: 'Build games. Turn play into pay.',
  epic: 'Make your next viral game.',
};

type MoneyGameCover = { id: string; src: string; genre?: string };
const MONEY_HERO_COLUMNS: [MoneyGameCover, MoneyGameCover][] = [
  [
    { id: 'screw-puzzle', src: moneyScrewPuzzleArt, genre: 'Screw puzzle' },
    { id: 'ball-match', src: moneyBallMatchArt },
  ],
  [
    { id: 'catch-piggy', src: moneyCatchPiggyArt, genre: 'Match three' },
    { id: 'tile-stack', src: moneyTileStackArt },
  ],
  [
    { id: 'snow-dash-runner', src: moneySnowDashArt, genre: 'Casual runner' },
    { id: 'block-blast', src: moneyBlockBlastArt },
  ],
  [
    { id: 'catch-goose-3d', src: moneyCatchGooseArt, genre: 'Hidden objects' },
    { id: 'catch-fish', src: moneyCatchFishArt },
  ],
];
const EPIC_HERO_IDS = [
  'silksong', 'ori', 'forza-horizon-5', 'gta-vi', 'black-myth-wukong', 'zelda', 'sea-of-stars',
];

function useGameHeroPlayback() {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const visible = useNearViewport(stage, '0px');
  const [playback, setPlayback] = useState<'hidden' | 'still' | 'play'>('hidden');
  useEffect(() => {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const syncPlayback = () => {
      if (document.hidden) setPlayback('hidden');
      else setPlayback(reducedMotion?.matches ? 'still' : 'play');
    };
    syncPlayback();
    document.addEventListener('visibilitychange', syncPlayback);
    reducedMotion?.addEventListener('change', syncPlayback);
    return () => {
      document.removeEventListener('visibilitychange', syncPlayback);
      reducedMotion?.removeEventListener('change', syncPlayback);
    };
  }, []);
  return { setStage, playback: visible ? playback : 'hidden' };
}

function GameHeroHighlight({ id }: { id: string }) {
  const clip = gamePreviewUrl(`hero-${id}`);
  return clip ? <AssetHoverVideo src={clip} className="om-sa-game-highlight" /> : null;
}

function MoneyGameCoverGallery() {
  const { t } = useI18n();
  const { setStage, playback } = useGameHeroPlayback();
  return (
    <div className="om-sa-game-cover-grid" ref={setStage}>
      {MONEY_HERO_COLUMNS.map(column => (
        <div className="om-sa-game-cover-column" key={column[0].id}>
          {column.map(card => (
            <figure key={card.id} className="om-sa-game-hero-cover" data-cover-id={card.id}>
              <img src={card.src} alt="" decoding="async" />
              {playback === 'play' && <GameHeroHighlight id={card.id} />}
              {card.genre && <figcaption>{t(card.genre)}</figcaption>}
            </figure>
          ))}
        </div>
      ))}
    </div>
  );
}

function EpicGameCoverStage() {
  const { setStage, playback } = useGameHeroPlayback();
  return (
    <div className="om-sa-game-cover-stage" ref={setStage} aria-hidden="true">
      {EPIC_HERO_IDS.map(id => (
        <figure key={id} className="om-sa-game-hero-cover">
          {playback !== 'hidden' && (
            <video key={playback} className="om-sa-game-highlight" src={gamePreviewUrl(`hero-${id}`)}
              autoPlay={playback === 'play'} muted loop playsInline preload={playback === 'play' ? 'auto' : 'metadata'} />
          )}
        </figure>
      ))}
    </div>
  );
}

function vizTypeToFilter(type: VisualizationType): string {
  if (type === 'dashboard') return 'dashboards';
  if (type === 'chart' || type === 'diagram') return 'charts';
  if (type === 'webgl') return 'webgl';
  return 'all';
}

export function findSuperAgentMode(id: string | null): SuperAgentModeSpec | null {
  return id ? SUPER_AGENT_MODES.find(item => item.id === id) ?? null : null;
}

const PAGE_BATCH_SIZE = 24;

type CuratedShowcaseCard = {
  id: string;
  title: string;
  subtitle: string[];
  seconds?: number;
  poster: string;
  posterPosition?: string;
  prompt: string;
  optionsPatch?: Partial<ModeComposerOptions>;
  referenceImage?: CuratedReferenceImage;
};

function buildImageCardsByCategory(category: string, isZh: boolean): CuratedShowcaseCard[] {
  const gpt: CuratedShowcaseCard[] = gptImageStory.cases.map((item, idx) => {
    const isEdit = item.destination.scene.id === 'image-edit';
    return {
      id: `gpt-${idx}`,
      title: item.example.title,
      subtitle: ['GPT Image 2.6', 'Image'],
      poster: item.example.poster,
      posterPosition: item.example.posterPosition,
      prompt: item.example.prompt,
      optionsPatch: { imageScene: isEdit ? 'image-edit' : 'text-to-image' },
      ...(isEdit
        ? {
            referenceImage: {
              url: speakerStudioRef,
              filename: 'speaker-studio.webp',
              title: 'Speaker studio reference',
            },
          }
        : {}),
    };
  });
  const t2i: CuratedShowcaseCard[] = sceneExamples['text-to-image'].map((ex, idx) => ({
    id: `t2i-${idx}`,
    title: ex.title,
    subtitle: ['Text to image'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'text-to-image' },
  }));
  const edit: CuratedShowcaseCard[] = sceneExamples['image-edit'].map((ex, idx) => ({
    id: `edit-${idx}`,
    title: ex.title,
    subtitle: ['Image editing'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'image-edit' },
    referenceImage: {
      url: speakerStudioRef,
      filename: 'speaker-studio.webp',
      title: 'Speaker studio reference',
    },
  }));
  const bg: CuratedShowcaseCard[] = sceneExamples['remove-background'].map((ex, idx) => ({
    id: `bg-${idx}`,
    title: ex.title,
    subtitle: ['Remove background'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'remove-background' },
    referenceImage: {
      url: speakerStudioRef,
      filename: 'speaker-studio.webp',
      title: 'Speaker studio reference',
    },
  }));
  const relight: CuratedShowcaseCard[] = sceneExamples.relight.map((ex, idx) => ({
    id: `relight-${idx}`,
    title: ex.title,
    subtitle: ['Relight'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'relight' },
    referenceImage: {
      url: speakerRoomRef,
      filename: 'speaker-room.webp',
      title: 'Speaker room reference',
    },
  }));
  const blend: CuratedShowcaseCard[] = sceneExamples['image-blend'].map((ex, idx) => ({
    id: `image-blend-${idx}`,
    title: ex.title,
    subtitle: ['Image blend'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'image-blend' },
    referenceImage: {
      url: lunarRef,
      filename: 'apollo-11.jpg',
      title: 'Astronaut reference',
    },
  }));

  const cinemaStills: CuratedShowcaseCard[] = [
    ...cinemaTemplates
      .filter(tpl => tpl.scene !== 'image-to-video')
      .map(tpl => {
        const copy = isZh ? tpl.zh : tpl.en;
        return {
          id: `still-cinema-${tpl.id}`,
          title: copy.title,
          subtitle: ['Cinema still', 'Visual reference'],
          poster: tpl.poster,
          prompt: copy.prompt,
          optionsPatch: { imageScene: 'text-to-image' as const },
        };
      }),
    ...seedanceStory.cases
      .filter(item => item.destination.scene.id !== 'image-to-video')
      .map((item, idx) => ({
        id: `still-seedance-${idx}`,
        title: item.example.title,
        subtitle: ['Key visual', 'Art direction'],
        poster: item.example.poster,
        posterPosition: item.example.posterPosition,
        prompt: item.example.prompt,
        optionsPatch: { imageScene: 'text-to-image' as const },
      })),
  ];

  if (category === 'gpt-image') return gpt;
  if (category === 'text-to-image') return t2i;
  if (category === 'image-edit') return edit;
  if (category === 'remove-background') return bg;
  if (category === 'image-blend') return blend;
  if (category === 'relight') return relight;

  const seenTitles = new Set<string>();
  const seenPosters = new Set<string>();
  const primary: CuratedShowcaseCard[] = [];
  const secondary: CuratedShowcaseCard[] = [];
  for (const item of [...gpt, ...t2i, ...edit, ...bg, ...blend, ...relight, ...cinemaStills]) {
    if (seenTitles.has(item.title)) continue;
    seenTitles.add(item.title);
    if (item.poster && !seenPosters.has(item.poster)) {
      seenPosters.add(item.poster);
      primary.push(item);
    } else {
      secondary.push(item);
    }
  }
  return [...primary, ...secondary];
}

function buildCinemaCardsByCategory(
  category: string,
  isZh: boolean,
  modeId?: SuperAgentCreationModeId,
): CuratedShowcaseCard[] {
  const videoOptionsPatch: Partial<ModeComposerOptions> | undefined = modeId === 'motion'
    ? { motionEngine: 'video-model' }
    : modeId === 'media'
      ? { mediaSubMode: 'video' }
      : undefined;
  const cinema: CuratedShowcaseCard[] = cinemaTemplates.map(tpl => {
    const copy = isZh ? tpl.zh : tpl.en;
    const referenceImage: CuratedReferenceImage | undefined = tpl.scene === 'image-to-video'
      ? (tpl.id === 'interior-first-frame'
          ? { url: speakerRoomRef, filename: 'speaker-room.webp', title: 'Interior first frame' }
          : { url: tpl.poster, filename: `${tpl.id}.webp`, title: copy.title, fallbackUrl: speakerStudioRef })
      : undefined;
    return {
      id: `cinema-${tpl.id}`,
      title: copy.title,
      subtitle: [tpl.model.name, tpl.aspect],
      seconds: tpl.duration,
      poster: tpl.poster,
      prompt: copy.prompt,
      ...(videoOptionsPatch ? { optionsPatch: videoOptionsPatch } : {}),
      ...(referenceImage ? { referenceImage } : {}),
    };
  });
  const seedance: CuratedShowcaseCard[] = seedanceStory.cases.map((item, idx) => {
    const referenceImage: CuratedReferenceImage | undefined = item.destination.scene.id === 'image-to-video'
      ? {
          url: item.example.poster,
          filename: 'product-first-frame.webp',
          title: item.example.title,
          fallbackUrl: speakerStudioRef,
        }
      : undefined;
    return {
      id: `seedance-${idx}`,
      title: item.example.title,
      subtitle: ['Seedance 2.5', 'Video'],
      poster: item.example.poster,
      posterPosition: item.example.posterPosition,
      prompt: item.example.prompt,
      ...(videoOptionsPatch ? { optionsPatch: videoOptionsPatch } : {}),
      ...(referenceImage ? { referenceImage } : {}),
    };
  });
  const videoScenes: CuratedShowcaseCard[] = (['video-camera-control', 'video-multi-shot'] as const).flatMap(sceneKey =>
    sceneExamples[sceneKey].map((ex, idx) => ({
      id: `${sceneKey}-${idx}`,
      title: ex.title,
      subtitle: [sceneKey === 'video-camera-control' ? 'Camera control' : 'Multi-shot'],
      poster: ex.poster,
      posterPosition: ex.posterPosition,
      prompt: ex.prompt,
      ...(videoOptionsPatch ? { optionsPatch: videoOptionsPatch } : {}),
    })),
  );
  const music: CuratedShowcaseCard[] = sceneExamples.music.map((ex, idx) => ({
    id: `audio-${idx}`,
    title: ex.title,
    subtitle: ex.model ? [ex.kind ?? 'Audio', ex.model] : [ex.kind ?? 'Audio'],
    seconds: ex.seconds,
    poster: ex.poster,
    prompt: ex.prompt,
    optionsPatch: {
      audioType: ex.kind === 'Sound effect' ? 'sfx' : 'music',
      audioModelId: 'auto',
    },
  }));
  const speech: CuratedShowcaseCard[] = sceneExamples.speech.map((ex, idx) => ({
    id: `speech-${idx}`,
    title: ex.title,
    subtitle: ['Text to speech'],
    poster: ex.poster,
    prompt: ex.prompt,
    optionsPatch: {
      audioType: 'voiceover',
      audioModelId: 'auto',
    },
  }));
  const audio: CuratedShowcaseCard[] = [...music, ...speech];

  const dedupe = (list: CuratedShowcaseCard[]) => {
    const seenTitles = new Set<string>();
    const seenPosters = new Set<string>();
    const primary: CuratedShowcaseCard[] = [];
    const secondary: CuratedShowcaseCard[] = [];
    for (const item of list) {
      if (seenTitles.has(item.title)) continue;
      seenTitles.add(item.title);
      if (item.poster && !seenPosters.has(item.poster)) {
        seenPosters.add(item.poster);
        primary.push(item);
      } else {
        secondary.push(item);
      }
    }
    return [...primary, ...secondary];
  };

  if (category === 'all-media') return dedupe([...cinema, ...seedance, ...videoScenes]);
  if (category === 'ai-video') return dedupe([...cinema, ...seedance, ...videoScenes]);
  if (category === 'cinema') return cinema;
  if (category === 'seedance') return seedance;
  if (category === 'video-scenes') return videoScenes;
  if (category === 'all-audio' || category === 'audio') return dedupe(audio);
  if (category === 'music') return dedupe(music);
  if (category === 'speech') return dedupe(speech);
  return dedupe([...cinema, ...seedance, ...videoScenes]);
}

type ShowcaseResource = SuperAgentResourceAttachment & { prompt?: string };

function motionTemplatePromptCard(tpl: GalleryTemplate): ShowcaseResource {
  return {
    id: tpl.id,
    kind: 'motion-template',
    title: tpl.title,
    subtitle: tpl.brand || tpl.subtitle || tpl.collection || 'Motion',
    previewUrl: tpl.posterUrl,
    tags: tpl.tags,
    prompt: [tpl.description?.trim(), tpl.styleDescription?.trim()].filter(Boolean).join('\n\n') || tpl.title,
  };
}

function motionSkillToAttachment(skill: MotionSkill): SuperAgentResourceAttachment {
  return {
    id: skill.id,
    kind: 'skill',
    title: skill.title,
    subtitle: `${skill.category} · ${skill.useWhen}`,
    previewUrl: skill.cover?.poster || skill.cover?.gif,
    tags: [skill.category],
  };
}

function ShowcaseActionCue({ label, selected = false }: { label: string; selected?: boolean }) {
  return (
    <span className="om-sa-showcase-action-cue" data-selected={selected || undefined} aria-hidden="true">
      <RemixIcon name={selected ? 'check-line' : 'sparkling-line'} size={13} />
      <span>{label}</span>
    </span>
  );
}

type FilterOption = { id: string; label: string; count?: number };

const gameGenreFilters = gameTags.filter(tag => tag.dimension === 'genre');

function galleryGenreTag(game: GameCard): string | null {
  return gameGenreTag(game.genreId) ?? gameGenreTag(game.genre);
}

function ResourceShowcaseThumb({ item, active = true, children }: { item: SuperAgentResourceAttachment; active?: boolean; children?: ReactNode }) {
  const { t } = useI18n();
  const [imgFailed, setImgFailed] = useState(false);

  if ((item.kind === 'design-template' || item.kind === 'design-project') && item.previewUrl) {
    return (
      <div className="om-sa-showcase-thumb om-sa-showcase-iframe-wrap" aria-hidden="true">
        <ScaledPreviewThumb src={item.previewUrl} title={item.title} active={active} />
        {children}
      </div>
    );
  }

  if (item.kind === 'asset' && item.modality === 'video' && item.previewUrl) {
    return (
      <div className="om-sa-showcase-thumb" data-modality="video" aria-hidden="true">
        <VideoFrameThumbnail key={item.previewUrl} src={item.previewUrl} fallbackLabel={t('Preview unavailable')} />
        {children}
      </div>
    );
  }

  const showImg =
    !imgFailed
    && Boolean(item.previewUrl)
    && (
      item.kind === 'motion-template'
      || item.kind === 'brand-kit'
      || item.kind === 'skill'
      || (item.kind === 'asset' && item.modality === 'image')
    );

  if (showImg) {
    return (
      <div className="om-sa-showcase-thumb" aria-hidden="true">
        <img src={item.previewUrl} alt="" loading="lazy" decoding="async" onError={() => setImgFailed(true)} />
        {children}
      </div>
    );
  }

  if (item.swatches?.length) {
    return (
      <div className="om-sa-showcase-thumb om-sa-showcase-swatches" aria-hidden="true">
        {item.swatches.slice(0, 5).map((hex, i) => (
          <span key={`${hex}-${i}`} style={{ background: hex }} />
        ))}
        {children}
      </div>
    );
  }

  return (
    <div className="om-sa-showcase-thumb om-sa-showcase-icon-fallback" aria-hidden="true">
      <RemixIcon name={resourceIcon(item)} size={24} />
      {children}
    </div>
  );
}

type GameSort = 'relevance' | 'plays' | 'newest';

type ResourceListState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; items: SuperAgentResourceAttachment[]; total: number; nextOffset: number | null; pageError?: boolean };

const loadingResources: ResourceListState = { status: 'loading' };

function useShowcaseResourceList(kind: 'asset' | 'brand-kit', enabled: boolean, modality?: Modality, query = '') {
  const key = JSON.stringify([kind, modality, query]);
  const initial: { key: string; state: ResourceListState; offset: number; attempt: number } = {
    key, state: loadingResources, offset: 0, attempt: 0,
  };
  const [request, setRequest] = useState(initial);
  const { state, offset, attempt } = request.key === key ? request : initial;
  if (request.key !== key) setRequest(initial);
  const loadingMore = state.status === 'ready' && offset > 0 && state.nextOffset === offset && !state.pageError;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const load = () => {
      void fetchWorkspaceResources({
        kind, modality, query, offset, limit: kind === 'asset' ? PAGE_BATCH_SIZE : 1000, signal: controller.signal,
      }).then(({ items, assetPage }) => {
        if (!Array.isArray(items) || (kind === 'asset' && !assetPage)) throw new Error('Invalid workspace resource list');
        if (controller.signal.aborted) return;
        setRequest(previous => {
          if (previous.key !== key) return previous;
          const prior = offset && previous.state.status === 'ready' ? previous.state.items : [];
          const merged = offset ? [...new Map([...prior, ...items].map(item => [item.id, item])).values()] : items;
          return { ...previous, state: {
            status: 'ready',
            items: merged,
            total: assetPage?.total ?? items.length,
            nextOffset: assetPage?.nextOffset ?? null,
          } };
        });
      }).catch(() => {
        if (controller.signal.aborted) return;
        setRequest(previous => previous.key !== key ? previous : {
          ...previous,
          state: offset && previous.state.status === 'ready'
            ? { ...previous.state, pageError: true }
            : { status: 'error' },
        });
      });
    };
    const timer = query && offset === 0 ? setTimeout(load, 160) : undefined;
    if (timer === undefined) load();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, enabled, modality, query, key, offset, attempt]);

  const loadMore = useCallback(() => {
    if (state.status !== 'ready' || state.nextOffset === null || loadingMore) return;
    const nextOffset = state.nextOffset;
    if (state.pageError) {
      setRequest(previous => ({ ...previous, state: { ...state, pageError: false }, attempt: previous.attempt + 1 }));
      return;
    }
    setRequest(previous => ({ ...previous, offset: nextOffset }));
  }, [loadingMore, state]);

  return {
    state,
    loadingMore,
    loadMore,
    retry: () => {
      setRequest(previous => ({ ...previous, state: loadingResources, offset: 0, attempt: previous.attempt + 1 }));
    },
  };
}

function filterByShowcaseQuery(items: SuperAgentResourceAttachment[], query: string) {
  if (!query) return items;
  return items.filter(item =>
    [item.id, item.title, item.subtitle, item.scenario, ...(item.tags ?? [])]
      .some(text => text?.toLocaleLowerCase().includes(query)),
  );
}

export function ModeResourceShowcase({
  active = true,
  browseGameTemplates = false,
  mode,
  attachments,
  composerText = '',
  modeOptions,
  playingGameId = null,
  onChangeModeOptions,
  onToggleAttachment,
  onPlayGame,
  onDeployGame,
  latestRemixedGame = null,
  onSurpriseMe,
  onPreloadGameFeed,
  composer,
  onApplyTemplate,
  onFocusComposer,
  onPickPrompt,
  onOpenAllResources,
  onOpenGameStudio,
  onOpenMotionEditor,
  motionEditorDisabled = false,
  onStartMotionScenario,
  onClose,
}: {
  active?: boolean;
  browseGameTemplates?: boolean;
  mode: SuperAgentModeSpec;
  attachments: SuperAgentResourceAttachment[];
  composerText?: string;
  modeOptions?: ModeComposerOptions;
  playingGameId?: string | null;
  onChangeModeOptions?: (patch: Partial<ModeComposerOptions>) => void;
  onToggleAttachment: (item: SuperAgentResourceAttachment) => boolean | void;
  onPlayGame?: (game: GameCard, leaderboardOrigin?: LeaderboardOrigin) => void;
  onDeployGame?: (game: GameCard) => void;
  /** Copy a template into the user's own games straight from the tile. */
  onRemixGame?: (game: GameCard) => void | Promise<GameCard | null | void>;
  /** Most recently remixed game created outside or inside the showcase so "My games" stays fresh. */
  latestRemixedGame?: GameCard | null;
  onSurpriseMe?: () => void;
  onPreloadGameFeed?: () => void;
  composer: ReactNode;
  onApplyTemplate: (options?: { remix?: boolean }) => void;
  onFocusComposer?: () => void;
  onPickPrompt: (prompt: string, meta?: PickPromptMeta) => void;
  onOpenAllResources: (category: ResourceCategoryTab) => void;
  onOpenGameStudio?: () => void;
  onOpenMotionEditor?: () => void;
  motionEditorDisabled?: boolean;
  onStartMotionScenario?: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const templateHeadingId = useId();

  // Motion & Cinema modes share Explore's full covered Motion template catalog.
  const coveredMotion = useCoveredTemplates(locale, mode.id === 'motion' || mode.id === 'media', { showFirstPage: true });
  const motionCatalog = useMemo(
    () => coveredMotion.catalog ?? coveredMotion.firstPage?.items ?? [],
    [coveredMotion.catalog, coveredMotion.firstPage],
  );
  const motionPurposes = useMemo(
    () => (coveredMotion.catalog ? templateCollectionFacets(coveredMotion.catalog).purposes : purposeOrder),
    [coveredMotion.catalog],
  );

  // Catalogs loaded when the associated mode or tab needs them.
  const [designTemplates, setDesignTemplates] = useState<SuperAgentResourceAttachment[] | null>(null);
  const [designProjects, setDesignProjects] = useState<SuperAgentResourceAttachment[] | null>(null);
  const [designSkills, setDesignSkills] = useState<SuperAgentResourceAttachment[] | null>(null);
  const [gameCatalog, setGameCatalog] = useState<GameCard[]>(() => [...communityGames, ...bundledGames]);
  // External H5 single games stay isolated from Explore's template grid and only feed the dedicated leaderboard column.
  const externalPlayableGames = useExternalPlayableGames(mode.id === 'game');
  const [loadingKind, setLoadingKind] = useState<string | null>(null);

  useEffect(() => {
    if (!latestRemixedGame) return;
    setGameCatalog(prev => [latestRemixedGame, ...prev.filter(item => item.id !== latestRemixedGame.id)]);
  }, [latestRemixedGame]);

  const [activeFilter, setActiveFilter] = useState<string>('all');
  const [gameShowcaseTab, setGameShowcaseTab] = useState('templates');
  const showGameLeaderboards = mode.id === 'game' && gameShowcaseTab === 'leaderboards';
  // The Community tab carries a dot until it is opened once after new items arrive.
  const communityChrome = useOptionalWorkspaceChrome();
  const [communityUnseen, setCommunityUnseen] = useState(() => hasUnseenCommunityItems());
  useEffect(() => { if (activeFilter === 'community') setCommunityUnseen(false); }, [activeFilter]);
  // A request that has been answered must not steer the next visit (e.g. Explore → "View all" a few seconds later).
  useEffect(() => { if (!active || mode.id !== 'game') clearCommunityTabRequest(); }, [active, mode.id]);
  const [activeSkillCategory, setActiveSkillCategory] = useState<SkillCategory | 'all'>('all');
  const activeMotionSceneId = useMemo<MotionSceneId | null>(() => {
    const trimmed = composerText.trim();
    if (!trimmed) return null;
    return MOTION_SCENES.find(scene => t(scene.prompt).trim() === trimmed)?.id ?? null;
  }, [composerText, t]);
  const [designQuery, setDesignQuery] = useState('');
  const [gameQuery, setGameQuery] = useState('');
  const [committedGameQuery, setCommittedGameQuery] = useState('');
  const [gameSearchComposing, setGameSearchComposing] = useState(false);
  const gameSearchComposingRef = useRef(false);
  const applyGameQuery = useCallback((next: string) => {
    setGameQuery(next);
    if (!gameSearchComposingRef.current) setCommittedGameQuery(next);
  }, []);
  const commitGameQuery = useCallback((next: string) => {
    gameSearchComposingRef.current = false;
    setGameSearchComposing(false);
    setGameQuery(next);
    setCommittedGameQuery(next);
  }, []);
  const [gameSort, setGameSort] = useState<GameSort>('relevance');
  const [visibleCount, setVisibleCount] = useState(PAGE_BATCH_SIZE);
  const [showcaseBarStuck, setShowcaseBarStuck] = useState(false);
  const gameTitleRef = useRef<HTMLDivElement>(null);
  const showcaseSectionRef = useRef<HTMLElement | null>(null);
  const showcaseBarSentinelRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const scrollToShowcase = useCallback((destination: 'templates' | 'game-title', fromNavigation = false) => {
    const target = destination === 'templates' ? showcaseSectionRef.current : gameTitleRef.current;
    if (!target) return;
    const reducedMotion = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = fromNavigation ? 'instant' : reducedMotion ? 'auto' : 'smooth';
    const scroller = target.closest<HTMLElement>('.om-sa-messages');
    if (scroller && typeof scroller.scrollTo === 'function') {
      const viewportTop = scroller.getBoundingClientRect().top;
      const compactHeader = fromNavigation
        ? scroller.closest('.om-sa-stream')?.querySelector('.om-sa-stream-head[data-compact-landing]')
        : null;
      const topInset = compactHeader
        ? Math.max(16, compactHeader.getBoundingClientRect().bottom - viewportTop + 8)
        : 16;
      const offset = target.getBoundingClientRect().top - viewportTop - topInset;
      if (!fromNavigation && destination === 'templates' && offset <= 32) return;
      if (Math.abs(offset) > 1) {
        scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + offset), behavior });
      }
      return;
    }
    target.scrollIntoView?.({ behavior, block: 'start' });
  }, []);

  useEffect(() => {
    if (!active || mode.id !== 'game' || !browseGameTemplates) return;
    setGameShowcaseTab('templates');
    // An entry elsewhere (the Explore banner) may have asked for the Community tab.
    setActiveFilter(consumeCommunityTabRequest() ? 'community' : 'all');
    commitGameQuery('');
    setGameSort('relevance');
    const frame = requestAnimationFrame(() => scrollToShowcase('templates', true));
    return () => cancelAnimationFrame(frame);
  }, [active, mode.id, browseGameTemplates, commitGameQuery, scrollToShowcase]);

  const publishedGameTemplates = useMemo(
    () => gameCatalog.filter(isMarketGame),
    [gameCatalog],
  );
  const gameTheme: GameHeroTheme = modeOptions?.gamePlayableAd === false ? 'epic' : 'money';
  const switchGameTheme = (next: GameHeroTheme) => {
    if (!onChangeModeOptions) return;
    // An attached built-in template blocks the money-making option while the hero keeps showing it, so
    // picking the shown mode still applies and drops that template.
    const templateBlocksMode = Boolean(modeOptions && !canChoosePlayableAd(modeOptions));
    if (next === gameTheme && !templateBlocksMode) return;
    // Picking a mode also drops a template from the other batch.
    onChangeModeOptions({ gamePlayableAd: next === 'money', gameTemplate: null });
  };
  const myGames = useMemo(
    () => gameCatalog.filter(g => g.source === 'mine').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [gameCatalog],
  );


  const isVideoMode = mode.id === 'motion' || mode.id === 'media';
  const isMotionGraphicsView =
    (mode.id === 'motion' && modeOptions?.motionEngine !== 'video-model')
    || (mode.id === 'media' && modeOptions?.mediaSubMode === 'motion');
  const isPureVideoView = isVideoMode && !isMotionGraphicsView;
  const effectiveHeroMode = isPureVideoView
    ? (findSuperAgentMode('media') ?? mode)
    : isMotionGraphicsView
      ? (findSuperAgentMode('motion') ?? mode)
      : mode;
  // Build real categories & live counts per mode.
  const filters = useMemo<FilterOption[]>(() => {
    const motionGraphicsFilters = (): FilterOption[] => {
      const hasFull = Boolean(coveredMotion.catalog);
      return [
        { id: 'all', label: 'All', count: hasFull ? motionCatalog.length : undefined },
        { id: 'top-100-brands', label: 'TOP 100 brands' },
        ...motionPurposes.map(purpose => ({
          id: `purpose:${purpose}`,
          label: purpose,
          count: hasFull ? templatesInCollection(motionCatalog, `purpose:${purpose}` as TemplateCollection).length : undefined,
        })),
        { id: 'ai-technology', label: aiTechnologyIndustry, count: hasFull ? templatesInCollection(motionCatalog, 'ai-technology').length : undefined },
        { id: 'black-friday', label: 'Black Friday collection' },
        { id: 'skills', label: 'Skill library', count: motionSkills.length },
        { id: 'brand-kit', label: 'Brand Kits' },
      ];
    };
    const pureVideoFilters = (): FilterOption[] => [
      { id: 'all-media', label: 'All video', count: buildCinemaCardsByCategory('all-media', isZh).length },
      { id: 'cinema', label: 'Cinema Studio', count: cinemaTemplates.length },
      { id: 'seedance', label: 'Seedance 2.5', count: seedanceStory.cases.length },
      { id: 'video-scenes', label: 'Camera & multi-shot', count: buildCinemaCardsByCategory('video-scenes', isZh).length },
      { id: 'asset', label: 'Workspace Assets' },
    ];
    switch (mode.id) {
      case 'design': {
        if (modeOptions?.designFormat === 'image') {
          return [
            { id: 'all-image', label: 'All image scenes', count: buildImageCardsByCategory('all-image', isZh).length },
            { id: 'gpt-image', label: 'GPT Image 2.6', count: gptImageStory.cases.length },
            { id: 'text-to-image', label: 'Text to image', count: sceneExamples['text-to-image'].length },
            { id: 'image-edit', label: 'Image edit', count: sceneExamples['image-edit'].length },
            { id: 'remove-background', label: 'Remove background', count: sceneExamples['remove-background'].length },
            { id: 'relight', label: 'Relight', count: sceneExamples.relight.length },
            { id: 'image-blend', label: 'Image blend', count: sceneExamples['image-blend'].length },
            { id: 'asset', label: 'Workspace Assets' },
            { id: 'brand-kit', label: 'Brand Kits' },
          ];
        }
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? designTemplates.length : undefined },
          ...designScenarios.map(sc => ({
            id: sc.id,
            label: sc.label,
            count: designTemplates ? designTemplates.filter(i => i.scenario === sc.id).length : undefined,
          })),
          ...(designProjects && designProjects.length > 0
            ? [{ id: 'my-designs', label: 'My designs', count: designProjects.length }]
            : []),
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'coding':
        return [];
      case 'research': {
        const all = (designTemplates ?? []).filter(isResearchTemplate);
        const reports = all.filter(isResearchReportTemplate);
        const boards = all.filter(isResearchBoardTemplate);
        const decks = all.filter(isResearchDeckTemplate);
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? all.length : undefined },
          { id: 'reports', label: 'Reports & Memos', count: designTemplates ? reports.length : undefined },
          { id: 'boards', label: 'Decision Boards', count: designTemplates ? boards.length : undefined },
          { id: 'decks', label: 'Research Decks', count: designTemplates ? decks.length : undefined },
          ...(designProjects && designProjects.length > 0
            ? [{ id: 'my-designs', label: 'My designs', count: designProjects.length }]
            : []),
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'visualization': {
        const all = (designTemplates ?? []).filter(isVizTemplate);
        const dashboards = all.filter(isVizDashboardTemplate);
        const charts = all.filter(isVizChartOrDiagramTemplate);
        const webgl = all.filter(item => item.scenario === 'webgl');
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? all.length : undefined },
          { id: 'dashboards', label: 'Dashboards', count: designTemplates ? dashboards.length : undefined },
          { id: 'charts', label: 'Charts & Diagrams', count: designTemplates ? charts.length : undefined },
          { id: 'webgl', label: '3D & WebGL', count: designTemplates ? webgl.length : undefined },
          ...(designProjects && designProjects.length > 0
            ? [{ id: 'my-designs', label: 'My designs', count: designProjects.length }]
            : []),
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'website': {
        const all = (designTemplates ?? []).filter(i => i.scenario !== 'deck' && i.scenario !== 'document' && i.scenario !== 'webgl');
        const proto = (designTemplates ?? []).filter(i => i.scenario === 'prototype');
        const mobile = (designTemplates ?? []).filter(i => i.scenario === 'mobile-app');
        const live = (designTemplates ?? []).filter(i => i.scenario === 'live-artifact');
        const clone = (designTemplates ?? []).filter(i => i.scenario === 'web-clone');
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? all.length : undefined },
          { id: 'prototype', label: 'Prototype', count: designTemplates ? proto.length : undefined },
          { id: 'mobile-app', label: 'Mobile App', count: designTemplates ? mobile.length : undefined },
          { id: 'live-artifact', label: 'Live artifact', count: designTemplates ? live.length : undefined },
          ...(clone.length ? [{ id: 'web-clone', label: 'Website clone', count: clone.length }] : []),
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'deck':
      case 'document': {
        const decks = (designTemplates ?? []).filter(i => i.scenario === 'deck');
        const docs = (designTemplates ?? []).filter(i => i.scenario === 'document');
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? decks.length + docs.length : undefined },
          { id: 'deck', label: 'Slide deck', count: designTemplates ? decks.length : undefined },
          { id: 'document', label: 'Document', count: designTemplates ? docs.length : undefined },
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'game': {
        const topEarningCount = publishedGameTemplates.filter(isTopEarningGame).length;
        const portraitCount = publishedGameTemplates.filter(g => g.orientation === 'portrait').length;
        return [
          { id: 'all', label: 'All', count: publishedGameTemplates.length },
          { id: 'community', label: 'Community' },
          ...(topEarningCount > 0 ? [{ id: 'top-earning', label: 'Top earning', count: topEarningCount }] : []),
          ...(myGames.length > 0 ? [{ id: 'mine', label: 'My games', count: myGames.length }] : []),
          ...gameGenreFilters.map(tag => ({
            id: `genre:${tag.id.slice('genre-'.length)}`,
            label: gameTagLabel(tag, locale),
            count: publishedGameTemplates.filter(item => galleryGenreTag(item) === tag.id).length,
          })),
          { id: 'portrait', label: 'Playable ads', count: portraitCount },
        ];
      }
      case 'motion':
      case 'media': {
        return isPureVideoView ? pureVideoFilters() : motionGraphicsFilters();
      }
      case 'image': {
        return [
          { id: 'all-image', label: 'All image scenes', count: buildImageCardsByCategory('all-image', isZh).length },
          { id: 'gpt-image', label: 'GPT Image 2.6', count: gptImageStory.cases.length },
          { id: 'text-to-image', label: 'Text to image', count: sceneExamples['text-to-image'].length },
          { id: 'image-edit', label: 'Image editing', count: sceneExamples['image-edit'].length },
          { id: 'remove-background', label: 'Remove background', count: sceneExamples['remove-background'].length },
          { id: 'image-blend', label: 'Image blend', count: sceneExamples['image-blend'].length },
          { id: 'relight', label: 'Relight', count: sceneExamples.relight.length },
          { id: 'design-template', label: 'Design templates', count: designTemplates?.length },
          { id: 'asset', label: 'Workspace Assets' },
          { id: 'brand-kit', label: 'Brand Kits' },
        ];
      }
      case 'audio': {
        return [
          { id: 'all-audio', label: 'All audio', count: buildCinemaCardsByCategory('all-audio', isZh).length },
          { id: 'music', label: 'Music & Soundtracks', count: sceneExamples.music.length },
          { id: 'speech', label: 'Voiceover & Speech', count: sceneExamples.speech.length },
          { id: 'asset', label: 'Workspace Audio' },
        ];
      }
    }
  }, [mode.id, modeOptions?.designFormat, isPureVideoView, designTemplates, designProjects, designSkills, publishedGameTemplates, myGames, coveredMotion.catalog, motionCatalog, motionPurposes, isZh, locale]);

  const brandKitList = useShowcaseResourceList('brand-kit', active && filters.some(filter => filter.id === 'brand-kit'));
  const resourceQuery = mode.id === 'design' || mode.id === 'research' || mode.id === 'visualization'
    ? designQuery.trim().toLocaleLowerCase()
    : '';
  const assetModality = mode.id === 'audio' ? 'audio' : isPureVideoView ? 'video' : 'image';
  const assetList = useShowcaseResourceList('asset', active && filters.some(filter => filter.id === 'asset'), assetModality, resourceQuery);
  const brandKits = useMemo(() => brandKitList.state.status === 'ready'
    ? filterByShowcaseQuery(brandKitList.state.items, resourceQuery)
    : null, [brandKitList.state, resourceQuery]);
  const assets = assetList.state.status === 'ready' ? assetList.state.items : null;
  const activeResourceList = activeFilter === 'brand-kit' ? brandKitList : activeFilter === 'asset' ? assetList : null;
  const workspaceCounts: Record<string, number | undefined> = {
    'brand-kit': brandKits?.length,
    asset: assetList.state.status === 'ready' ? assetList.state.total : undefined,
  };

  // Reset active tab when switching mode.
  useEffect(() => {
    if (mode.id !== 'design' && !isVideoMode) {
      // On entering game mode this runs after the browse effect above, so it has to honour the same request.
      setActiveFilter(mode.id === 'game' ? (consumeCommunityTabRequest() ? 'community' : 'all') : filters[0]?.id ?? 'all');
    }
    setActiveSkillCategory('all');
    setGameShowcaseTab('templates');
    setDesignQuery('');
    commitGameQuery('');
    setGameSort('relevance');
    setVisibleCount(PAGE_BATCH_SIZE);
  }, [mode.id]);

  // Sync Video showcase filter when switching between AI Video and Motion Graphics.
  useEffect(() => {
    if (!isVideoMode) return;
    setActiveFilter(isPureVideoView ? 'all-media' : 'all');
  }, [isVideoMode, isPureVideoView]);

  const prevAudioTypeRef = useRef(modeOptions?.audioType);
  useEffect(() => {
    const nextAudioType = modeOptions?.audioType;
    const prevAudioType = prevAudioTypeRef.current;
    prevAudioTypeRef.current = nextAudioType;
    if (mode.id === 'audio' && nextAudioType && prevAudioType && nextAudioType !== prevAudioType) {
      setActiveFilter(nextAudioType === 'voiceover' ? 'speech' : 'music');
    }
  }, [mode.id, modeOptions?.audioType]);

  const prevImageSceneRef = useRef<ImageDesignScene | undefined>(modeOptions?.imageScene);

  // Sync Design Studio showcase filter with the selected design medium & module.
  useEffect(() => {
    if (mode.id !== 'design') return;
    setActiveFilter(
      modeOptions?.designFormat === 'image'
        ? 'all-image'
        : (modeOptions?.designScenario ?? 'prototype'),
    );
  }, [mode.id, modeOptions?.designFormat, modeOptions?.designScenario]);

  // Sync Image scene pill changes into the Image showcase tab.
  useEffect(() => {
    const nextScene = modeOptions?.imageScene;
    const prevScene = prevImageSceneRef.current;
    prevImageSceneRef.current = nextScene;
    if (mode.id === 'design' && modeOptions?.designFormat === 'image' && nextScene && prevScene && nextScene !== prevScene) {
      setActiveFilter(nextScene);
    }
  }, [mode.id, modeOptions?.designFormat, modeOptions?.imageScene]);

  useEffect(() => {
    if (mode.id === 'design') setDesignQuery('');
  }, [mode.id, modeOptions?.designFormat]);

  const prevResearchFormatRef = useRef<ResearchDeliverableFormat | undefined>(modeOptions?.researchFormat);
  useEffect(() => {
    const next = modeOptions?.researchFormat;
    const prev = prevResearchFormatRef.current;
    prevResearchFormatRef.current = next;
    if (mode.id === 'research' && next && prev && next !== prev) {
      setActiveFilter(researchFormatToFilter(next));
    }
  }, [mode.id, modeOptions?.researchFormat]);

  const prevVizTypeRef = useRef<VisualizationType | undefined>(modeOptions?.vizType);
  useEffect(() => {
    const next = modeOptions?.vizType;
    const prev = prevVizTypeRef.current;
    prevVizTypeRef.current = next;
    if (mode.id === 'visualization' && next && prev && next !== prev) {
      setActiveFilter(vizTypeToFilter(next));
    }
  }, [mode.id, modeOptions?.vizType]);

  // Reset visible scroll window when filter changes.
  useEffect(() => {
    setVisibleCount(PAGE_BATCH_SIZE);
  }, [activeFilter, activeSkillCategory, designQuery, committedGameQuery, gameSort]);

  // Fetch the remaining design and game catalogs as needed.
  useEffect(() => {
    let cancelled = false;
    const ensure = async (kind: 'design-template' | 'design-project' | 'design-skill') => {
      if (kind === 'design-template' && designTemplates !== null) return;
      if (kind === 'design-project' && designProjects !== null) return;
      if (kind === 'design-skill' && designSkills !== null) return;
      setLoadingKind(kind);
      try {
        const res = await fetchWorkspaceResources({ kind, limit: 600 });
        if (cancelled) return;
        if (kind === 'design-template') setDesignTemplates(res.items);
        if (kind === 'design-project') setDesignProjects(res.items);
        if (kind === 'design-skill') setDesignSkills(res.items);
      } catch {
        if (cancelled) return;
        if (kind === 'design-template') setDesignTemplates([]);
        if (kind === 'design-project') setDesignProjects([]);
        if (kind === 'design-skill') setDesignSkills([]);
      } finally {
        if (!cancelled) setLoadingKind(prev => (prev === kind ? null : prev));
      }
    };

    if (mode.id === 'design') {
      if (modeOptions?.designFormat !== 'image') {
        void ensure('design-template');
        void ensure('design-project');
        if (activeFilter === 'design-skill') void ensure('design-skill');
      }
    } else if (mode.id === 'website' || mode.id === 'deck' || mode.id === 'research' || mode.id === 'visualization') {
      void ensure('design-template');
      if (mode.id === 'research' || mode.id === 'visualization') {
        void ensure('design-project');
      }
      if (activeFilter === 'design-skill') void ensure('design-skill');
    } else if (mode.id === 'game') {
      void gameApi.catalog().then(res => {
        if (!cancelled && Array.isArray(res?.games)) {
          setGameCatalog([...communityGames, ...(res.games.length || res.templateSource === 'prism' ? res.games : bundledGames)]);
        }
      }).catch(() => {
        // Fallback keeps bundled + community games.
      });
    } else if (mode.id === 'image' && activeFilter === 'design-template') {
      void ensure('design-template');
    }

    return () => {
      cancelled = true;
    };
  }, [mode.id, modeOptions?.designFormat, activeFilter, designTemplates, designProjects, designSkills]);

  // Resolve active curated cards (Image / Cinema / Audio / AI Video).
  const curatedCards = useMemo<CuratedShowcaseCard[] | null>(() => {
    if (mode.id === 'design' && modeOptions?.designFormat === 'image' && activeFilter !== 'asset' && activeFilter !== 'brand-kit') {
      const base = buildImageCardsByCategory(activeFilter, isZh);
      const needle = designQuery.trim().toLocaleLowerCase();
      if (!needle) return base;
      return base.filter(card =>
        [card.title, t(card.title), ...(Array.isArray(card.subtitle) ? card.subtitle : [card.subtitle]), card.prompt]
          .some(text => text.toLocaleLowerCase().includes(needle)),
      );
    }
    if (mode.id === 'image' && activeFilter !== 'asset' && activeFilter !== 'brand-kit' && activeFilter !== 'design-template') {
      return buildImageCardsByCategory(activeFilter, isZh);
    }
    if ((isPureVideoView || mode.id === 'audio') && activeFilter !== 'asset') {
      return buildCinemaCardsByCategory(activeFilter, isZh, mode.id);
    }
    return null;
  }, [mode.id, modeOptions?.designFormat, isPureVideoView, activeFilter, designQuery, isZh, t]);

  // Resolve full resource items for all other tabs (NO 12-item cap!).
  const resourceItems = useMemo<ShowcaseResource[]>(() => {
    if (curatedCards) return [];
    const applyDesignSearch = (items: SuperAgentResourceAttachment[]) => filterByShowcaseQuery(items, resourceQuery);
    if ((mode.id === 'design' || mode.id === 'research' || mode.id === 'visualization') && activeFilter === 'my-designs') {
      return applyDesignSearch(designProjects ?? []);
    }
    if (activeFilter === 'brand-kit') return brandKits ?? [];
    if (activeFilter === 'design-template') return applyDesignSearch(designTemplates ?? []);
    if (activeFilter === 'design-skill') {
      const all = designSkills ?? [];
      if (mode.id === 'design') {
        const activeScen = modeOptions?.designScenario ?? 'prototype';
        return applyDesignSearch([...all].sort((a, b) => Number(b.scenario === activeScen) - Number(a.scenario === activeScen)));
      }
      if (mode.id === 'research') {
        const score = (s: SuperAgentResourceAttachment) =>
          (RESEARCH_SKILL_IDS.has(s.id) ? 2 : 0) + (s.scenario === 'document' || s.scenario === 'deck' ? 1 : 0);
        return applyDesignSearch([...all].sort((a, b) => score(b) - score(a)));
      }
      if (mode.id === 'visualization') {
        const score = (s: SuperAgentResourceAttachment) =>
          (VIZ_SKILL_IDS.has(s.id) ? 2 : 0) + (s.scenario === 'live-artifact' || s.scenario === 'webgl' ? 1 : 0);
        return applyDesignSearch([...all].sort((a, b) => score(b) - score(a)));
      }
      if (mode.id === 'deck') {
        const scoped = all.filter(s => s.scenario === 'deck' || s.scenario === 'document');
        return scoped.length ? scoped : all;
      }
      if (mode.id === 'game') {
        const scoped = all.filter(s => s.scenario === 'webgl' || s.scenario === 'live-artifact' || s.scenario === 'prototype');
        return scoped.length ? scoped : all;
      }
      return all;
    }
    if (activeFilter === 'asset') return assets ?? [];
    if (isMotionGraphicsView) {
      if (activeFilter === 'skills') {
        const list = activeSkillCategory === 'all'
          ? motionSkills
          : motionSkills.filter(s => s.category === activeSkillCategory);
        return list.map(motionSkillToAttachment);
      }
      if (activeFilter === 'top-100-brands') {
        return rankDiscoverySeries(groupBrandSeries(motionCatalog)).map(b => motionTemplatePromptCard(b.items[0]));
      }
      if (activeFilter === 'black-friday') {
        return blackFridayTemplates(motionCatalog, locale).flatMap(stage => stage.items).map(motionTemplatePromptCard);
      }
      if (activeFilter !== 'all') {
        return templatesInCollection(motionCatalog, activeFilter as TemplateCollection).map(motionTemplatePromptCard);
      }
      return motionCatalog.map(motionTemplatePromptCard);
    }
    // Design templates (design / research / visualization / website / deck / game)
    const all = designTemplates ?? [];
    if (mode.id === 'design') {
      const scoped = activeFilter === 'all' ? all : all.filter(i => i.scenario === activeFilter);
      return applyDesignSearch(scoped);
    }
    if (mode.id === 'research') {
      const scoped = activeFilter === 'reports'
        ? all.filter(isResearchReportTemplate)
        : activeFilter === 'boards'
          ? all.filter(isResearchBoardTemplate)
          : activeFilter === 'decks'
            ? all.filter(isResearchDeckTemplate)
            : all.filter(isResearchTemplate);
      return applyDesignSearch(scoped);
    }
    if (mode.id === 'visualization') {
      const scoped = activeFilter === 'dashboards'
        ? all.filter(isVizDashboardTemplate)
        : activeFilter === 'charts'
          ? all.filter(isVizChartOrDiagramTemplate)
          : activeFilter === 'webgl'
            ? all.filter(i => i.scenario === 'webgl')
            : all.filter(isVizTemplate);
      return applyDesignSearch(scoped);
    }
    if (activeFilter !== 'all') return all.filter(i => i.scenario === activeFilter);
    if (mode.id === 'deck') return all.filter(i => i.scenario === 'deck' || i.scenario === 'document');
    if (mode.id === 'game') return all.filter(i => i.scenario === 'webgl' || i.scenario === 'live-artifact' || i.scenario === 'prototype');
    return all.filter(i => i.scenario !== 'deck' && i.scenario !== 'document' && i.scenario !== 'webgl');
  }, [curatedCards, activeFilter, activeSkillCategory, mode.id, modeOptions?.designFormat, modeOptions?.designScenario, isMotionGraphicsView, resourceQuery, brandKits, designSkills, assets, motionCatalog, locale, designTemplates, designProjects]);

  const showGameCards = mode.id === 'game' && activeFilter !== 'brand-kit';

  const gameSearchOutcome = useMemo(() => {
    if (!showGameCards || showGameLeaderboards || activeFilter === 'community') {
      return { matches: [] as GameCard[], fallbackKind: 'none' as const, fallbackGames: [] as GameCard[] };
    }
    const needle = committedGameQuery.trim();
    const base = activeFilter === 'mine'
      ? myGames
      : activeFilter === 'top-earning'
        ? publishedGameTemplates.filter(isTopEarningGame)
        : activeFilter === 'portrait'
          ? publishedGameTemplates.filter(g => g.orientation === 'portrait')
          : activeFilter.startsWith('genre:')
            ? publishedGameTemplates.filter(item => galleryGenreTag(item) === `genre-${activeFilter.slice(6)}`)
            : publishedGameTemplates;
    const result = searchGamesWithFallback(base, publishedGameTemplates, needle, {
      locale,
      t,
      isFilteredCategory: activeFilter !== 'all' && activeFilter !== 'mine',
    });
    const matched = activeFilter === 'mine'
      ? [...result.matches]
      : gameSort === 'plays'
        ? [...result.matches].sort((a, b) => b.plays - a.plays)
        : gameSort === 'newest'
          ? [...result.matches].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          : needle
            ? [...result.matches]
            : interleavePortrait(result.matches);
    return {
      matches: matched,
      fallbackKind: result.fallbackKind,
      fallbackGames: result.fallbackGames,
    };
  }, [showGameCards, showGameLeaderboards, activeFilter, publishedGameTemplates, myGames, committedGameQuery, gameSort, locale, t]);
  const filteredGames = gameSearchOutcome.matches;
  const popularGameTopics = useMemo(() => popularGameSearchTopics(locale), [locale]);

  const totalCount = showGameCards
    ? filteredGames.length
    : curatedCards
      ? curatedCards.length
      : resourceItems.length;
  const assetPage = activeFilter === 'asset' && assetList.state.status === 'ready' ? assetList.state : null;
  const hasMore = assetPage ? assetPage.nextOffset !== null : visibleCount < totalCount;
  const loadMore = useCallback(() => {
    if (assetPage) assetList.loadMore();
    else setVisibleCount(prev => Math.min(totalCount, prev + PAGE_BATCH_SIZE));
  }, [assetPage, assetList.loadMore, totalCount]);

  // Automatic continuous scrolling via IntersectionObserver.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || assetPage?.pageError || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          loadMore();
        }
      },
      { rootMargin: '280px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [assetPage?.pageError, hasMore, loadMore]);

  // Track when the game showcase filter bar pins to the top of the scroll viewport so it gains a frosted backdrop only while stuck.
  useEffect(() => {
    if (mode.id !== 'game' || showGameLeaderboards) {
      setShowcaseBarStuck(false);
      return;
    }
    const sentinel = showcaseBarSentinelRef.current;
    const scroller = sentinel?.closest<HTMLElement>('.om-sa-messages') ?? null;
    if (!sentinel || !scroller) return;
    const syncStuck = () => {
      const next = sentinel.getBoundingClientRect().top <= scroller.getBoundingClientRect().top + 1;
      setShowcaseBarStuck(prev => (prev === next ? prev : next));
    };
    syncStuck();
    scroller.addEventListener('scroll', syncStuck, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(syncStuck) : null;
    observer?.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', syncStuck);
      observer?.disconnect();
    };
  }, [mode.id, showGameLeaderboards]);

  const isLoading = activeResourceList ? activeResourceList.state.status === 'loading' : !curatedCards
    && (
      (isMotionGraphicsView && activeFilter !== 'skills' && activeFilter !== 'black-friday' && motionCatalog.length === 0 && !coveredMotion.failed)
      || (activeFilter === 'design-skill' && designSkills === null)
      || (activeFilter === 'my-designs' && designProjects === null)
      || ((mode.id === 'website' || mode.id === 'deck' || mode.id === 'research' || mode.id === 'visualization' || (mode.id === 'design' && modeOptions?.designFormat !== 'image'))
        && activeFilter !== 'design-skill'
        && activeFilter !== 'my-designs'
        && designTemplates === null)
      || (loadingKind !== null && totalCount === 0)
    );

  const selectedKeys = useMemo(() => new Set(attachments.map(resourceKey)), [attachments]);
  const selectGameForAgent = (game: GameCard) => {
    if (game.multiplayer || isExternalEmbedRemixBlocked(game.id)) return;
    const title = localizedGameTitle(game, locale);
    if (game.source === 'mine') {
      const att = toGameResourceAttachment(game, title);
      const alreadyAttached = selectedKeys.has(resourceKey(att));
      onToggleAttachment(att);
      if (!alreadyAttached) {
        onApplyTemplate();
        onFocusComposer?.();
      }
      return;
    }
    const isSelected = modeOptions?.gameTemplate?.id === game.id;
    onChangeModeOptions?.({
      gameTemplate: isSelected ? null : game,
    });
    if (!isSelected) {
      onApplyTemplate({ remix: true });
      onFocusComposer?.();
    }
  };
  const playShowcaseGame = (game: GameCard, options?: { fromLeaderboard?: boolean; position?: number; leaderboardOrigin?: LeaderboardOrigin }) => {
    if (!options?.fromLeaderboard) {
      reportGameClick('game_market', 'open_game', game, options?.position === undefined ? {} : { position: options.position });
    }
    if (onPlayGame) onPlayGame(game, options?.leaderboardOrigin);
    else selectGameForAgent(game);
  };
  const lastGameSearchKeyRef = useRef('');
  const gameSearchTimerRef = useRef<number | null>(null);
  const clearGameSearchTimer = () => {
    if (gameSearchTimerRef.current !== null) {
      window.clearTimeout(gameSearchTimerRef.current);
      gameSearchTimerRef.current = null;
    }
  };
  const flushSettledGameSearch = () => {
    if (!showGameCards || showGameLeaderboards || activeFilter === 'community' || gameSearchComposingRef.current) return;
    const trimmed = committedGameQuery.trim();
    if (!isReportableGameSearchQuery(trimmed)) return;
    const categoryKey = activeFilter.startsWith('genre:') ? activeFilter.slice(6) : activeFilter;
    const key = `${trimmed}\0${categoryKey}\0${filteredGames.length}`;
    if (key === lastGameSearchKeyRef.current) return;
    clearGameSearchTimer();
    lastGameSearchKeyRef.current = key;
    reportGameSearch(newTrackingId(), trimmed, filteredGames.length, categoryKey);
  };
  useEffect(() => {
    if (!showGameCards || showGameLeaderboards || activeFilter === 'community' || gameSearchComposing) return;
    const trimmed = committedGameQuery.trim();
    if (!trimmed) {
      lastGameSearchKeyRef.current = '';
      return;
    }
    if (!isReportableGameSearchQuery(trimmed)) return;
    const categoryKey = activeFilter.startsWith('genre:') ? activeFilter.slice(6) : activeFilter;
    const key = `${trimmed}\0${categoryKey}\0${filteredGames.length}`;
    if (key === lastGameSearchKeyRef.current) return;
    gameSearchTimerRef.current = window.setTimeout(() => {
      gameSearchTimerRef.current = null;
      lastGameSearchKeyRef.current = key;
      reportGameSearch(newTrackingId(), trimmed, filteredGames.length, categoryKey);
    }, GAME_SEARCH_SETTLE_MS);
    return clearGameSearchTimer;
  }, [showGameCards, showGameLeaderboards, committedGameQuery, gameSearchComposing, activeFilter, filteredGames.length]);
  const isImageMode = mode.id === 'image' || (mode.id === 'design' && modeOptions?.designFormat === 'image');
  const showPromptCue = isImageMode || isVideoMode;
  function applyCardPrompt(card: CuratedShowcaseCard) {
    onPickPrompt(t(card.prompt), { optionsPatch: card.optionsPatch, referenceImage: card.referenceImage ?? null });
    onApplyTemplate();
  }
  const visibleGames = showGameCards ? filteredGames.slice(0, visibleCount) : null;
  const renderShowcaseGameCard = (
    game: GameCard,
    coverAspectRatio: number,
    preview: ReactNode,
    sourceList: readonly GameCard[],
  ) => {
    const title = localizedGameTitle(game, locale);
    const cover = coverUrl(game) ?? (game.source === 'mine' ? genreCovers[game.genre] : null);
    const isMine = game.source === 'mine';
    const mineAttachment = isMine ? toGameResourceAttachment(game, title) : null;
    const isSelected = isMine
      ? Boolean(mineAttachment && selectedKeys.has(resourceKey(mineAttachment)))
      : modeOptions?.gameTemplate?.id === game.id;
    const isPlaying = playingGameId === game.id;
    // Tiles here play the game on click, so a remix draft copied from a playable game is not "waiting".
    const status = gameStatusBadge(game, findRemixSource(game, gameCatalog));
    const isTopEarning = isTopEarningGame(game);

    return (
      <article
        key={game.id}
        className="om-sa-game-tile om-sa-game-showcase-card"
        data-orientation={game.orientation ?? 'landscape'}
        data-game-preview-id={game.source !== 'mine' ? game.id : undefined}
        data-selected={isSelected || undefined}
        data-playing={isPlaying || undefined}
      >
        <Button
          variant="plain"
          type="button"
          className="om-sa-game-tile-cover"
          style={{ aspectRatio: coverAspectRatio }}
          aria-label={onPlayGame ? t('Try game: {title}', { title }) : t('Play {title}', { title })}
          disabled={game.multiplayer && !onPlayGame}
          onPointerEnter={() => {
            onPreloadGameFeed?.();
            preconnectGame(game);
          }}
          onFocus={() => {
            onPreloadGameFeed?.();
            preconnectGame(game);
          }}
          onClick={() => {
            const position = sourceList.indexOf(game);
            playShowcaseGame(game, position >= 0 ? { position } : undefined);
          }}
        >
          {cover ? (
            <img src={cover} alt="" loading="lazy" decoding="async" />
          ) : (
            <div className="om-sa-game-tile-placeholder">
              <RemixIcon name="gamepad-line" size={24} />
              <span>{title}</span>
            </div>
          )}
          {preview}
          {isTopEarning && !status && !(game.external && !game.external.embeddable) && !game.multiplayer && (
            <span className="om-sa-game-top-badge">
              <RemixIcon name="sparkling-fill" size={11} />
              <span>{t('Top earning')}</span>
            </span>
          )}
          {status && (
            <span className="om-sa-game-status" data-tone={game.status}>
              {game.status === 'building' && <RemixIcon name="loader-4-line" size={12} />}
              {t(status)}
            </span>
          )}
          {game.external && !game.external.embeddable && (
            <span className="om-sa-game-status">
              <RemixIcon name="external-link-line" size={12} />
              {t('External link')}
            </span>
          )}
          {game.multiplayer && !status && (
            <span className="om-sa-game-status">
              <RemixIcon name="group-line" size={12} />
              {t('{count} players', { count: game.maxPlayers })}
            </span>
          )}
        </Button>

        {(!game.multiplayer || onDeployGame) && (
          <div className="om-sa-game-tile-actions" data-visible={isSelected || undefined}>
            {onDeployGame && (game.status === 'ready' || game.status === 'published') && (
              <IconButton
                variant="plain"
                type="button"
                className="om-sa-game-tile-deploy"
                title={t('Share')}
                aria-label={`${t('Share')}: ${title}`}
                onClick={() => onDeployGame(game)}
                icon={<RemixIcon name="share-forward-line" size={13} />}
              />
            )}
            {/* The 1-click reskin entry sits between share and remix and opens the template detail directly. */}
            {!isMine && onPlayGame && remixTemplateFor(game.id) && (
              <GameSkinStrip
                template={remixTemplateFor(game.id)!}
                onOpen={() => {
                  requestRemixPanelOpen(game.id);
                  reportGameRemixClick('skin_option', game, 'open');
                  playShowcaseGame(game);
                }}
              />
            )}
            {!game.multiplayer && !isExternalEmbedRemixBlocked(game.id) && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-game-tile-remix"
                data-composer-source
                data-selected={isSelected ? true : undefined}
                aria-pressed={isSelected}
                title={`${isMine ? t('Attach') : t('Remix', undefined, 'game')}: ${title}`}
                aria-label={`${isMine ? t('Attach') : t('Remix', undefined, 'game')}: ${title}`}
                onClick={() => {
                  if (!isMine && !isSelected) reportGameClick('game_market', 'remix_game', game);
                  selectGameForAgent(game);
                }}
              >
                <RemixIcon
                  name={isMine ? (isSelected ? 'check-line' : 'add-line') : 'sparkling-line'}
                  size={12}
                />
                <span>
                  {isMine ? (isSelected ? t('Selected') : t('Attach')) : t('Remix', undefined, 'game')}
                </span>
              </Button>
            )}
          </div>
        )}


        <div className="om-sa-game-tile-meta">
          {cover && (
            <span className="om-sa-game-tile-icon" aria-hidden="true">
              <img src={cover} alt="" loading="lazy" decoding="async" />
            </span>
          )}
          <strong>{title}</strong>
          <div className="om-sa-game-tile-play-meta">
            {isMine && game.shareStats?.status === 'published' ? (
              <span className="om-sa-game-tile-plays" data-testid="sa-game-tile-live-stats">
                {gameSharePlayCounts(game.shareStats).plays > 0 ? (
                  <>
                    <RemixIcon name="bar-chart-box-line" size={13} />
                    <span>
                      {t('{players} players · {plays} plays', {
                        players: gameSharePlayCounts(game.shareStats).uniquePlayers.toLocaleString(locale),
                        plays: gameSharePlayCounts(game.shareStats).plays.toLocaleString(locale),
                      })}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="om-web-publish-dot" aria-hidden="true" />
                    <span>{t('Live')}</span>
                  </>
                )}
              </span>
            ) : !game.external && game.plays > 0 && (
              <span className="om-sa-game-tile-plays">
                <RemixIcon name="play-circle-line" size={13} />
                {formatPlays(game.plays, locale)}
              </span>
            )}
            <span
              className="om-sa-showcase-action-cue"
              data-playing={isPlaying || undefined}
              aria-hidden="true"
            >
              <RemixIcon name="play-fill" size={13} />
              <span>{isPlaying ? t('Playing') : t('Try game')}</span>
            </span>
          </div>
        </div>
      </article>
    );
  };
  const visibleCurated = !showGameCards && curatedCards ? curatedCards.slice(0, visibleCount) : null;
  const visibleResources = !showGameCards && !curatedCards
    ? assetPage ? resourceItems : resourceItems.slice(0, visibleCount)
    : [];

  function renderShowcaseTabs(templates: ReactNode) {
    if (mode.id !== 'game') return templates;
    return (
      <Tabs
        value={gameShowcaseTab}
        className="om-sa-game-showcase"
        onValueChange={tab => {
          if (tab === gameShowcaseTab) return;
          setGameShowcaseTab(tab);
          if (tab === 'leaderboards') {
            reportGameClick('game_market', 'category_select', null, optionFilter('leaderboard'));
          } else if (tab === 'assets' || tab === 'news') {
            reportGameClick('game_market', 'category_select', null, optionFilter(tab === 'assets' ? '3d-assets' : 'news'));
          }
        }}
      >
        <div className="om-sa-game-showcase-nav">
          <TabsList className="om-sa-game-showcase-tabs flex rounded-none bg-transparent p-0" aria-label={t('Game Studio')}>
            <Tab value="leaderboards" className="om-sa-game-showcase-tab">
              <span className="om-sa-tab-rank-icon" aria-hidden="true"><RemixIcon name="bar-chart-fill" size={15} /><RemixIcon name="sparkling-fill" size={8} /></span>
              {t('Leaderboards')}
            </Tab>
            <Tab value="templates" className="om-sa-game-showcase-tab">
              <RemixIcon name="grid-fill" size={15} />
              {t('Templates')}
            </Tab>
            <Tab value="news" className="om-sa-game-showcase-tab">
              <RemixIcon name="file-text-fill" size={15} />
              {t('News')}
            </Tab>
            <Tab value="assets" className="om-sa-game-showcase-tab">
              <RemixIcon name="box-3-line" size={15} />
              {t('Free assets')}
            </Tab>
          </TabsList>
          {onSurpriseMe && (
            <Button
              variant="ghost"
              type="button"
              className="om-sa-game-bar-surprise"
              onPointerEnter={() => onPreloadGameFeed?.()}
              onFocus={() => onPreloadGameFeed?.()}
              onClick={onSurpriseMe}
            >
              <GamepadIcon size={14} />
              <span>{t('Play a random game')}</span>
            </Button>
          )}
        </div>
        <TabPanel value="leaderboards">
          <GameLeaderboards
            games={publishedGameTemplates}
            externalGames={externalPlayableGames}
            getTitle={game => localizedGameTitle(game, locale)}
            onPreloadGameFeed={onPreloadGameFeed}
            onOpen={(game, leaderboardOrigin) => playShowcaseGame(game, { fromLeaderboard: true, leaderboardOrigin })}
            onRemix={game => {
              if (game.multiplayer || isExternalEmbedRemixBlocked(game.id)) return;
              // Attach the template as a reference, prefill an editable prompt, and focus the composer
              // so the user can review or customize their request before sending.
              onChangeModeOptions?.({ gameTemplate: game });
              onApplyTemplate({ remix: true });
              onFocusComposer?.();
            }}
            onCreateFromTrend={(opportunity) => {
              onPickPrompt(opportunity.prompt, {
                optionsPatch: {
                  gameGenre: opportunity.gameGenre,
                  gameOrientation: opportunity.orientation,
                  gameTemplate: null,
                },
                clearGameAttachments: true,
                autoSend: true,
              });
              onApplyTemplate();
            }}
          />
        </TabPanel>
        <TabPanel value="templates" className="om-sa-game-template-panel">{templates}</TabPanel>
        <TabPanel value="assets">
          <GameAssets3D onUse={prompt => {
            // Seed the composer and leave sending to the reader, like the community feed's briefs.
            onPickPrompt(prompt, { optionsPatch: { gameTemplate: null }, clearGameAttachments: true });
            onApplyTemplate();
            onFocusComposer?.();
          }} />
        </TabPanel>
        <TabPanel value="news">
          <GameCommunityFeed
            signedIn={getMotionSignedIn()}
            onRequireSignIn={() => void startDirectAccountSignIn('community_signin', communityChrome?.openAccountSettings)}
            games={publishedGameTemplates}
            getGameTitle={game => localizedGameTitle(game, locale)}
            onPlayGame={game => playShowcaseGame(game)}
            onCreate={({ prompt }) => {
              onPickPrompt(prompt, { optionsPatch: { gameTemplate: null }, clearGameAttachments: true });
              onApplyTemplate();
              onFocusComposer?.();
            }}
          />
        </TabPanel>
      </Tabs>
    );
  }

  const heroCopy = (
    <div
      className="om-sa-mode-hero-copy"
      key={mode.id === 'game' ? `copy-${gameTheme}` : undefined}
      ref={mode.id === 'game' ? gameTitleRef : undefined}
    >
      <h2>{t(mode.id === 'game' ? GAME_HERO_TITLES[gameTheme] : effectiveHeroMode.title)}</h2>
      {mode.id === 'game' && <PublishTargets />}
      {mode.id !== 'design' && mode.id !== 'motion' && effectiveHeroMode.subtitle && <p className="om-muted">{t(effectiveHeroMode.subtitle)}</p>}
    </div>
  );

  return (
    <div className="om-sa-mode-showcase">
      {(mode.id !== 'game' || !playingGameId) && <div
        className="om-sa-mode-hero"
        data-game-theme={mode.id === 'game' ? gameTheme : undefined}
      >
        {mode.id !== 'game' && mode.id !== 'design' && mode.id !== 'motion' && (
          <div className="om-sa-mode-hero-close">
            <IconButton
              variant="ghost"
              className="motion-icon-button"
              aria-label={t('Close')}
              onClick={onClose}
              icon={<RemixIcon name="close-line" size={16} />}
            />
          </div>
        )}
        {mode.id === 'game' ? (
          <div className="om-sa-game-stage" data-theme={gameTheme}>
            {onChangeModeOptions && (
              <div className="om-sa-game-mode-switch" role="radiogroup" aria-label={t('Game type')} data-theme={gameTheme}>
                <span className="om-sa-game-mode-thumb" aria-hidden="true" />
                {(['money', 'epic'] as const).map(id => (
                  <Button
                    key={id}
                    variant="plain"
                    type="button"
                    role="radio"
                    aria-checked={gameTheme === id}
                    data-active={gameTheme === id || undefined}
                    className="om-sa-game-mode-option"
                    onClick={() => switchGameTheme(id)}
                  >
                    <GameModeIcon name={id === 'money' ? 'coins' : 'flame'} />
                    <span>{(id === 'money' ? t('Playable ad', undefined, 'game mode') : t('Viral game'))}</span>
                  </Button>
                ))}
              </div>
            )}
            <div className="om-sa-game-cover-slot">
              {gameTheme === 'epic' && <EpicGameCoverStage />}
            </div>
            {heroCopy}
            {gameTheme === 'money' && (
              <MoneyGameCoverGallery />
            )}
          </div>
        ) : (
          <>
            {mode.id !== 'design' && mode.id !== 'motion' && (
              <span className="om-creation-icon om-sa-mode-hero-icon" data-tone={effectiveHeroMode.tone} aria-hidden="true">
                <RemixIcon name={effectiveHeroMode.icon} size={22} />
              </span>
            )}
            {heroCopy}
          </>
        )}

        {mode.id === 'game' && (
          <div className="om-sa-game-genre-strip" role="group" aria-label={t('Genre')}>
            {gameGenres.map(id => {
              const selected = modeOptions?.gameGenre === id;
              const figure = genreFigures[id];
              const label = t(genreLabels[id]);
              return (
                <Button
                  key={id}
                  variant="plain"
                  type="button"
                  className="om-sa-game-genre-card"
                  data-genre={id}
                  title={label}
                  aria-pressed={selected}
                  data-active={selected || undefined}
                  // Picking a figure only sets the brief's genre, like the composer's genre picker; the
                  // template list below and the scroll position stay where they are.
                  onClick={() => onChangeModeOptions?.({ gameGenre: selected ? null : id })}
                >
                  <span className="om-sa-game-genre-art" aria-hidden="true">
                    {figure ? <img src={figure} alt="" decoding="async" /> : <RemixIcon name="gamepad-line" size={22} />}
                  </span>
                  <span className="om-sa-game-genre-name">{label}</span>
                </Button>
              );
            })}
          </div>
        )}

        {mode.id === 'research' && (() => {
          const activeFormat = modeOptions?.researchFormat ?? 'report';
          return (
            <div className="om-sa-design-module-strip" role="group" aria-label={t('Deliverable')}>
              {RESEARCH_FORMAT_CHOICES.map(choice => {
                const selected = activeFormat === choice.id;
                return (
                  <Button
                    key={choice.id}
                    variant="plain"
                    type="button"
                    className="om-sa-design-module-card"
                    aria-pressed={selected}
                    data-active={selected || undefined}
                    onClick={() => {
                      onChangeModeOptions?.({ researchFormat: choice.id });
                      setActiveFilter(researchFormatToFilter(choice.id));
                    }}
                  >
                    <span className="om-sa-design-module-icon" aria-hidden="true">
                      <RemixIcon name={choice.icon} size={15} />
                    </span>
                    <span>{t(choice.label)}</span>
                  </Button>
                );
              })}
            </div>
          );
        })()}

        {mode.id === 'visualization' && (() => {
          const activeType = modeOptions?.vizType ?? 'dashboard';
          return (
            <div className="om-sa-design-module-strip" data-cols="5" role="group" aria-label={t('Visual type')}>
              {VIZ_TYPE_CHOICES.map(choice => {
                const selected = activeType === choice.id;
                return (
                  <Button
                    key={choice.id}
                    variant="plain"
                    type="button"
                    className="om-sa-design-module-card"
                    aria-pressed={selected}
                    data-active={selected || undefined}
                    onClick={() => {
                      onChangeModeOptions?.(visualizationOptionsPatch(choice.id));
                      setActiveFilter(vizTypeToFilter(choice.id));
                    }}
                  >
                    <span className="om-sa-design-module-icon" aria-hidden="true">
                      <RemixIcon name={choice.icon} size={15} />
                    </span>
                    <span>{t(choice.label)}</span>
                  </Button>
                );
              })}
            </div>
          );
        })()}

      </div>}
      <div className="om-sa-mode-composer-group">
        {mode.id === 'design' && (
          <DesignModuleDeck
            isHtml={modeOptions?.designFormat !== 'image'}
            activeScenario={modeOptions?.designScenario ?? 'prototype'}
            onSelectImage={() => {
              onChangeModeOptions?.({ designFormat: 'image' });
              setActiveFilter('all-image');
            }}
            onSelectScenario={scenario => {
              onChangeModeOptions?.(designScenarioOptionsPatch(scenario));
              setActiveFilter(scenario);
            }}
          />
        )}
        {mode.id === 'motion' && isMotionGraphicsView && (
          <MotionSceneDeck
            selectedSceneId={activeMotionSceneId}
            onSelectScene={scene => {
              reportCreativeClick('creative_studio', 'studio_bar', 'select_scene', { studio: 'motion', navTarget: scene.id });
              onPickPrompt(t(scene.prompt), { referenceImage: null });
            }}
          />
        )}
        {composer}
        {mode.id === 'motion' && (onOpenMotionEditor || onStartMotionScenario) && (
          <div className="om-sa-motion-landing-actions">
            {onOpenMotionEditor && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-motion-landing-link"
                disabled={motionEditorDisabled}
                onClick={() => {
                  reportCreativeClick('creative_studio', 'studio_bar', 'open_editor', { studio: 'motion' });
                  onOpenMotionEditor();
                }}
              >
                <span>{t('Open Motion Editor')}</span>
                <RemixIcon name="arrow-right-line" size={14} />
              </Button>
            )}
            {onStartMotionScenario && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-motion-landing-link"
                onClick={() => {
                  reportCreativeClick('creative_studio', 'studio_bar', 'select_scene', { studio: 'motion', navTarget: 'workflows' });
                  onStartMotionScenario();
                }}
              >
                <span>{t('Start workflow')}</span>
                <RemixIcon name="arrow-right-line" size={14} />
              </Button>
            )}
          </div>
        )}
        {mode.id !== 'game' && !(mode.id === 'motion' && isMotionGraphicsView) && (
        <div
          className="om-sa-mode-ideas"
          data-composer-source
          data-design-strip={mode.id === 'design' ? 'true' : undefined}
        >
          {mode.id === 'design' ? (
            <>
              <span className="om-sa-design-ideas-label">{t('Try:')}</span>
              <div className="om-sa-design-ideas-row">
                {DESIGN_MODULE_QUICK_IDEAS[
                  modeOptions?.designFormat === 'image' ? 'image' : (modeOptions?.designScenario ?? 'prototype')
                ].map(idea => (
                  <Button
                    key={idea.title}
                    variant="plain"
                    type="button"
                    className="om-sa-idea-chip"
                    onClick={() => onPickPrompt(t(idea.prompt), {
                      ...(idea.optionsPatch ? { optionsPatch: idea.optionsPatch } : {}),
                      referenceImage: null,
                    })}
                  >
                    <span>{t(idea.title)}</span>
                  </Button>
                ))}
              </div>
            </>
          ) : (
            effectiveHeroMode.quickIdeas.map(idea => (
              <Button
                key={idea.title}
                variant="plain"
                type="button"
                className="om-sa-idea-chip"
                onClick={() => onPickPrompt(t(idea.prompt), {
                  ...(idea.optionsPatch ? { optionsPatch: idea.optionsPatch } : {}),
                  referenceImage: null,
                })}
              >
                <span className="om-sa-tone-icon" data-tone={effectiveHeroMode.tone} aria-hidden="true">
                  <RemixIcon name="sparkling-line" size={12} />
                </span>
                <span>{t(idea.title)}</span>
              </Button>
            ))
          )}
        </div>
        )}
      </div>

      {mode.id !== 'coding' && (
      <section ref={showcaseSectionRef} className="om-sa-showcase-panel" aria-labelledby={templateHeadingId}>
        <h3 id={templateHeadingId} className={mode.id === 'game' ? 'sr-only' : 'om-sa-showcase-heading'}>{t('Discover templates')}</h3>
        {renderShowcaseTabs(<>
        {mode.id === 'game' && (
          <div ref={showcaseBarSentinelRef} className="om-sa-showcase-bar-sentinel" aria-hidden="true" />
        )}
        <div className="om-sa-showcase-bar" data-stuck={mode.id === 'game' && showcaseBarStuck ? 'true' : undefined}>
          {(() => {
            const tablistClass = mode.id === 'game' ? 'om-sa-showcase-tabs om-game-category-tabs' : 'om-sa-showcase-tabs';
            const tabButtons = filters.map(({ id, label, count = workspaceCounts[id] }) => (
              <Button
                key={id}
                variant="plain"
                type="button"
                role="tab"
                aria-selected={activeFilter === id}
                data-active={activeFilter === id || undefined}
                data-featured={id === 'top-earning' || id === 'community' || undefined}
                className="om-sa-showcase-tab"
                onClick={() => {
                  if (mode.id === 'game' && activeFilter !== id) {
                    const categoryKey = id.startsWith('genre:') ? id.slice(6) : id;
                    reportGameClick('game_market', 'category_select', null, optionFilter(categoryKey));
                  }
                  setActiveFilter(id);
                  if (mode.id === 'game' && id !== 'all') {
                    requestAnimationFrame(() => scrollToShowcase('templates'));
                  }
                  if (mode.id === 'design') {
                    if (modeOptions?.designFormat === 'image') {
                      if (
                        id === 'text-to-image'
                        || id === 'image-edit'
                        || id === 'remove-background'
                        || id === 'relight'
                        || id === 'image-blend'
                      ) {
                        onChangeModeOptions?.({ imageScene: id });
                      }
                    } else if (isDesignScenario(id)) {
                      onChangeModeOptions?.(designScenarioOptionsPatch(id));
                    }
                  } else if (mode.id === 'image') {
                    if (
                      id === 'text-to-image'
                      || id === 'image-edit'
                      || id === 'remove-background'
                      || id === 'relight'
                      || id === 'image-blend'
                    ) {
                      onChangeModeOptions?.({ imageScene: id });
                    }
                  } else if (mode.id === 'audio') {
                    if (id === 'music') {
                      onChangeModeOptions?.({ audioType: 'music', audioModelId: 'auto' });
                    } else if (id === 'speech') {
                      onChangeModeOptions?.({ audioType: 'voiceover', audioModelId: 'auto' });
                    }
                  }
                }}
              >
                {id === 'top-earning' && <RemixIcon name="money-cny-circle-fill" size={14} />}
                {id === 'community' && <RemixIcon name="group-line" size={15} />}
                <span>{id === 'community' ? t(label, undefined, 'game community') : t(label)}</span>
                {id === 'community' && communityUnseen && activeFilter !== 'community' && <span className="om-game-community-tab-dot" aria-hidden="true" />}
                {typeof count === 'number' && <span className="om-sa-tab-count">{count}</span>}
              </Button>
            ));
            return mode.id === 'game'
              ? <ChipRail className={tablistClass} role="tablist" aria-label={t('Template filters')}>{tabButtons}</ChipRail>
              : (
                <HorizontalRail
                  label="Template filters"
                  className="om-category-strip om-sa-showcase-tabs-rail"
                  viewportClassName="om-category-strip-viewport"
                  selection={activeFilter}
                  plainArrows
                >
                  <div className={tablistClass} role="tablist" aria-label={t('Template filters')}>{tabButtons}</div>
                </HorizontalRail>
              );
          })()}
          {(mode.id === 'design' || mode.id === 'research' || mode.id === 'visualization') ? (
            <div className="om-sa-design-bar-controls">
              <span className="om-field om-sa-game-search om-sa-design-search">
                <RemixIcon name="search-line" size={14} />
                <input
                  value={designQuery}
                  placeholder={t('Filter templates…')}
                  aria-label={t('Filter templates…')}
                  onChange={event => setDesignQuery(event.target.value)}
                />
                {designQuery && (
                  <IconButton
                    variant="plain"
                    className="om-sa-game-search-clear"
                    aria-label={t('Clear')}
                    onClick={() => setDesignQuery('')}
                    icon={<RemixIcon name="close-line" size={12} />}
                  />
                )}
              </span>
              <Button
                variant="plain"
                type="button"
                className="om-sa-showcase-more"
                onClick={() => onOpenAllResources(
                  activeFilter === 'brand-kit' ? 'brand-kit'
                    : activeFilter === 'asset' ? 'asset'
                    : activeFilter === 'skills' || activeFilter === 'design-skill' ? 'skills'
                    : activeFilter === 'my-designs' ? 'projects'
                    : modeOptions?.designFormat === 'image' ? 'asset'
                    : mode.pickerCategory,
                )}
              >
                <span>{t('View all')}</span>
                <RemixIcon name="arrow-right-up-line" size={13} />
              </Button>
            </div>
          ) : showGameCards ? (
            <div className="om-sa-game-bar-controls">
              <span className="om-field om-sa-game-search">
                <RemixIcon name="search-line" size={14} />
                <input
                  value={gameQuery}
                  placeholder={t('Search')}
                  aria-label={t('Search games')}
                  onFocus={() => reportGameClick('game_market', 'search_focus')}
                  onBlur={event => {
                    const nextFocus = event.relatedTarget as Element | null;
                    if (nextFocus?.closest('.om-sa-game-search-clear')) return;
                    flushSettledGameSearch();
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && !gameSearchComposingRef.current) {
                      flushSettledGameSearch();
                    }
                  }}
                  onCompositionStart={() => { gameSearchComposingRef.current = true; setGameSearchComposing(true); }}
                  onCompositionEnd={event => {
                    commitGameQuery(event.currentTarget.value);
                    if (activeFilter === 'community') setActiveFilter('all');
                  }}
                  onChange={event => {
                    applyGameQuery(event.target.value);
                    if (activeFilter === 'community') setActiveFilter('all');
                  }}
                />
                {gameQuery && (
                  <IconButton
                    variant="plain"
                    className="om-sa-game-search-clear"
                    aria-label={t('Clear')}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => commitGameQuery('')}
                    icon={<RemixIcon name="close-line" size={12} />}
                  />
                )}
              </span>
              {activeFilter !== 'mine' && (
                <div className="om-sa-game-sort">
                  <Select
                    label={t('Sort')}
                    value={gameSort}
                    onCommit={next => {
                      if (next !== gameSort) reportGameClick('game_market', 'sort_option', null, optionFilter(next));
                      setGameSort(next as GameSort);
                      if (activeFilter === 'community') setActiveFilter('all');
                    }}
                    options={[
                      { value: 'relevance', label: t('Default sort') },
                      { value: 'plays', label: t('Most played') },
                      { value: 'newest', label: t('Newest') },
                    ]}
                  />
                </div>
              )}
            </div>
          ) : (
            <Button
              variant="plain"
              type="button"
              className="om-sa-showcase-more"
              onClick={() => {
                onOpenAllResources(
                  activeFilter === 'brand-kit' ? 'brand-kit'
                    : activeFilter === 'asset' ? 'asset'
                    : activeFilter === 'skills' || activeFilter === 'design-skill' ? 'skills'
                    : isPureVideoView ? 'asset'
                    : isMotionGraphicsView ? 'motion-template'
                    : mode.pickerCategory,
                );
              }}
            >
              <span>{t('View all')}</span>
              <RemixIcon name="arrow-right-up-line" size={13} />
            </Button>
          )}
        </div>

        {isMotionGraphicsView && activeFilter === 'skills' && (
          <div className="om-sa-showcase-subtabs" role="tablist" aria-label={t('Skill categories')}>
            <Button
              variant="plain"
              type="button"
              role="tab"
              aria-selected={activeSkillCategory === 'all'}
              data-active={activeSkillCategory === 'all' || undefined}
              className="om-sa-showcase-subtab"
              onClick={() => setActiveSkillCategory('all')}
            >
              <span>{t('All')}</span>
              <span className="om-sa-tab-count">{motionSkills.length}</span>
            </Button>
            {skillCategories.map(cat => {
              const count = motionSkills.filter(s => s.category === cat).length;
              return (
                <Button
                  key={cat}
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={activeSkillCategory === cat}
                  data-active={activeSkillCategory === cat || undefined}
                  className="om-sa-showcase-subtab"
                  onClick={() => setActiveSkillCategory(cat)}
                >
                  <span>{t(cat)}</span>
                  <span className="om-sa-tab-count">{count}</span>
                </Button>
              );
            })}
          </div>
        )}

        {mode.id === 'game' && activeFilter === 'community' ? (
          <GameCommunityFeed
            signedIn={getMotionSignedIn()}
            onRequireSignIn={() => void startDirectAccountSignIn('community_signin', communityChrome?.openAccountSettings)}
            games={publishedGameTemplates}
            getGameTitle={game => localizedGameTitle(game, locale)}
            onPlayGame={game => playShowcaseGame(game)}
            onCreate={({ prompt }) => {
              // Seed the composer and leave sending to the reader, who usually wants to adjust the brief first.
              onPickPrompt(prompt, { optionsPatch: { gameTemplate: null }, clearGameAttachments: true });
              onApplyTemplate();
              onFocusComposer?.();
            }}
          />
        ) : visibleGames ? (
          visibleGames.length === 0 ? (
            committedGameQuery.trim() ? (
              <div className="om-game-search-recovery" data-fallback-kind={gameSearchOutcome.fallbackKind}>
                <GameSearchRecovery
                  fallbackKind={gameSearchOutcome.fallbackKind}
                  query={committedGameQuery}
                  topics={popularGameTopics}
                  showAllCategories={activeFilter !== 'all'}
                  onCreateWithAi={() => {
                    const draft = buildGameSearchCreatePrompt(committedGameQuery.trim(), locale);
                    if (!draft) return;
                    onPickPrompt(draft);
                    onApplyTemplate();
                    onFocusComposer?.();
                  }}
                  onShowAllCategories={() => setActiveFilter('all')}
                  onClear={() => commitGameQuery('')}
                  onPickTopic={topic => {
                    setActiveFilter('all');
                    commitGameQuery(topic);
                  }}
                />
                {gameSearchOutcome.fallbackGames.length > 0 && (
                  <GameMasonry
                    games={gameSearchOutcome.fallbackGames}
                    active={active}
                    minColumn={248}
                    gap={12}
                    className="om-sa-game-masonry"
                    columnClassName="om-sa-game-masonry-column"
                    render={(game, coverAspectRatio, preview) =>
                      renderShowcaseGameCard(game, coverAspectRatio, preview, gameSearchOutcome.fallbackGames)}
                  />
                )}
              </div>
            ) : (
              <div className="om-sa-showcase-empty">
                <p className="om-muted">{t('No matching games')}</p>
              </div>
            )
          ) : (
            <GameMasonry
              games={visibleGames}
              active={active}
              minColumn={248}
              gap={12}
              className="om-sa-game-masonry"
              columnClassName="om-sa-game-masonry-column"
              render={(game, coverAspectRatio, preview) =>
                renderShowcaseGameCard(game, coverAspectRatio, preview, visibleGames)}
            />
          )
        ) : (
        <div className="om-sa-showcase-grid" aria-busy={isLoading}>
          {visibleCurated && visibleCurated.length > 0 ? (
            visibleCurated.map(card => (
              <Button
                key={card.id}
                variant="plain"
                type="button"
                className="om-sa-showcase-card"
                data-composer-source
                aria-label={showPromptCue ? `${t('Use this prompt')}: ${t(card.title)}` : undefined}
                onClick={() => applyCardPrompt(card)}
              >
                <div className="om-sa-showcase-thumb" aria-hidden="true">
                  <img
                    src={card.poster}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    style={card.posterPosition ? { objectPosition: card.posterPosition } : undefined}
                  />
                  {showPromptCue && <ShowcaseActionCue label={t('Use this prompt')} />}
                </div>
                {!showPromptCue && (
                  <span className="om-sa-showcase-check" aria-hidden="true"><RemixIcon name="arrow-right-up-line" size={13} /></span>
                )}
                <div className="om-sa-showcase-meta">
                  <strong>{t(card.title)}</strong>
                  <small>{[...card.subtitle.map(label => t(label)), ...(card.seconds ? [t('{count}s', { count: card.seconds })] : [])].join(' · ')}</small>
                </div>
              </Button>
            ))
          ) : visibleCurated ? (
            <div className="om-sa-showcase-empty">
              <p className="om-muted">{t('No matching resources found')}</p>
              {designQuery && (
                <Button
                  variant="ghost"
                  className="om-button h-auto"
                  onClick={() => setDesignQuery('')}
                >
                  {t('Clear')}
                </Button>
              )}
            </div>
          ) : isLoading ? (
            Array.from({ length: 10 }, (_, idx) => (
              <div key={idx} className="om-sa-showcase-skeleton">
                <Skeleton style={{ width: '100%', height: 130 }} />
              </div>
            ))
          ) : activeResourceList?.state.status === 'error' ? (
            <div className="om-sa-showcase-empty">
              <p className="om-muted" role="status">{t('Could not load workspace resources')}</p>
              <Button variant="ghost" type="button" className="om-button h-auto" onClick={activeResourceList.retry}>
                {t('Retry')}
              </Button>
            </div>
          ) : !visibleResources.length ? (
            <div className="om-sa-showcase-empty">
              <p className="om-muted">{t('No matching resources found')}</p>
              <Button
                variant="ghost"
                className="om-button h-auto"
                onClick={() => onOpenAllResources(activeFilter === 'asset' || activeFilter === 'brand-kit' ? activeFilter : mode.pickerCategory)}
              >
                {t('Browse workspace resources')}
              </Button>
            </div>
          ) : (
            visibleResources.map(item => {
              const isSelected = !item.prompt && selectedKeys.has(resourceKey(item));
              const mediaTemplate = showPromptCue && (item.kind === 'motion-template' || item.kind === 'design-template');
              const actionLabel = item.prompt ? t('Use this prompt') : isSelected ? t('Selected') : t('Attach');
              const subtitle = resourceDisplaySubtitle(item, t);
              return (
                <Button
                  key={resourceKey(item)}
                  variant="plain"
                  type="button"
                  className="om-sa-showcase-card"
                  data-composer-source
                  aria-pressed={item.prompt ? undefined : isSelected}
                  aria-label={mediaTemplate ? `${actionLabel}: ${resourceDisplayTitle(item, t)}` : undefined}
                  data-selected={isSelected || undefined}
                  onClick={() => {
                    if (item.prompt) {
                      onPickPrompt(item.prompt, { referenceImage: null });
                      onApplyTemplate();
                    } else if (onToggleAttachment(item)) {
                      onApplyTemplate();
                      onFocusComposer?.();
                    }
                  }}
                >
                  <ResourceShowcaseThumb item={item} active={active}>
                    {mediaTemplate && <ShowcaseActionCue label={actionLabel} selected={isSelected} />}
                  </ResourceShowcaseThumb>
                  {!mediaTemplate && (
                    <span className="om-sa-showcase-check" aria-hidden="true"><RemixIcon name={isSelected ? 'check-line' : 'add-line'} size={13} /></span>
                  )}
                  <div className="om-sa-showcase-meta">
                    <strong>{resourceDisplayTitle(item, t)}</strong>
                    {subtitle && <small>{subtitle}</small>}
                  </div>
                </Button>
              );
            })
          )}
        </div>
        )}

        {hasMore && (
          <div ref={sentinelRef} className="om-sa-showcase-load-more">
            <Button
              variant="plain"
              type="button"
              className="om-sa-load-more-btn"
              disabled={Boolean(assetPage && assetList.loadingMore)}
              onClick={loadMore}
            >
              <span>{assetPage?.pageError ? t('Retry') : t('Load more')}</span>
              <span className="om-sa-tab-count">{assetPage ? Math.max(0, assetPage.total - assetPage.items.length) : totalCount - visibleCount}</span>
            </Button>
          </div>
        )}
        </>)}
      </section>
      )}
    </div>
  );
}
