import type { ScenarioCategory, ScenarioId } from '../../../shared/scenarios';

/**
 * Lightweight routing & breadcrumb metadata kept inside the entry shell so
 * `main.tsx` does not statically pull heavy showcase catalogs (`cinemaTemplates`,
 * `sceneShowcase`, `skillCatalog`, `modelHubs`, `shared/scenarios`,
 * `shared/black-friday-collection`) on initial load.
 *
 * Parity with the canonical source modules is enforced by `studio/src/shellBoundary.test.ts`.
 */
export const CINEMA_TEMPLATE_SCENES: Readonly<Record<string, 'text-to-video' | 'image-to-video'>> = {
  'drink-splash-slow-motion': 'text-to-video',
  'lunar-tracking-shot': 'text-to-video',
  'interior-first-frame': 'image-to-video',
  'product-window-light-push-in': 'image-to-video',
  'product-light-reveal': 'text-to-video',
};

export function cinemaTemplateScene(id: string | null | undefined): 'text-to-video' | 'image-to-video' | undefined {
  return id ? CINEMA_TEMPLATE_SCENES[id] : undefined;
}

export const MODEL_HUB_LATEST_MODELS: Readonly<Record<string, string>> = {
  'seedance-2-5': 'Seedance 2.5',
  'gpt-image-2-6': 'GPT Image 2.0',
  'fable-5-2': 'Claude Fable 5.2',
  'gemini-4': 'Gemini 4 Neon',
};

export function modelHubLatestModel(id: string | null | undefined): string | undefined {
  return id ? MODEL_HUB_LATEST_MODELS[id] : undefined;
}

export const SCENARIO_CATEGORY_IDS: readonly ScenarioCategory[] = ['topic', 'campaign', 'role'];

export function findScenarioCategoryId(id: string | null | undefined): ScenarioCategory | null {
  return SCENARIO_CATEGORY_IDS.find(value => value === id) ?? null;
}

const SKILL_POSTER_SNAPSHOT =
  'https://raw.githubusercontent.com/nexu-io/openmotion/008e46e896a72f4e5bd743fe1c4a5752240d2e8f/studio/src/motion/skill-covers/';

export const MEGA_MENU_DEMO_POSTERS = {
  'text-to-image': SKILL_POSTER_SNAPSHOT + 'light-shadow-product.webp',
  'text-to-video': SKILL_POSTER_SNAPSHOT + 'splash-float-product.webp',
  'image-to-video': SKILL_POSTER_SNAPSHOT + 'light-shadow-product.webp',
  'video-camera-control': SKILL_POSTER_SNAPSHOT + 'babylon-js.webp',
} as const;

export interface ScenarioRoutingMeta {
  readonly id: ScenarioId;
  readonly title: string;
  readonly studioTitle: string;
  readonly studioZhTitle: string;
  readonly steps: readonly string[];
}

export const SCENARIO_ROUTING_META: readonly ScenarioRoutingMeta[] = [
  {
    id: 'motion-full-chain',
    title: 'Idea to Motion Film',
    studioTitle: 'Story Film Studio',
    studioZhTitle: '品牌故事与动效短片',
    steps: ['brief', 'storyboard', 'motion-film', 'soundtrack', 'social'],
  },
  {
    id: 'gemini-4-neon',
    title: 'Interactive Code Animation',
    studioTitle: 'Code Motion Studio',
    studioZhTitle: '交互代码动效实验室',
    steps: ['brief', 'code-animation', 'stills', 'film', 'social'],
  },
  {
    id: 'design-full-chain',
    title: 'Landing Page & Launch Kit',
    studioTitle: 'Launch Kit Studio',
    studioZhTitle: '宣发全套交付',
    steps: ['brief', 'landing-page', 'page-images', 'embed-images', 'promo-video', 'social'],
  },
  {
    id: 'black-friday',
    title: 'Black Friday Promo Kit',
    studioTitle: 'Promo Kit Studio',
    studioZhTitle: '电商大促带货套件',
    steps: ['brief', 'product-images', 'detail-page', 'sales-film', 'social'],
  },
  {
    id: 'ai-influencer',
    title: 'Virtual Creator Episode',
    studioTitle: 'Virtual Creator Studio',
    studioZhTitle: '达人口播与自播套件',
    steps: ['brief', 'persona', 'home-page', 'voice', 'talking-video', 'social'],
  },
];

export function findScenarioRouting(id: unknown): ScenarioRoutingMeta | undefined {
  return SCENARIO_ROUTING_META.find(scenario => scenario.id === id);
}

export function findScenarioStepId(scenario: ScenarioRoutingMeta, stepId: unknown): string | null {
  return typeof stepId === 'string' && scenario.steps.includes(stepId) ? stepId : null;
}

export const BLACK_FRIDAY_SKILL_IDS = [
  'openmotion-sale-countdown',
  'openmotion-sale-promo',
  'openmotion-sale-carousel',
] as const;
