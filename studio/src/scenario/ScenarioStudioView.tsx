import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import { Button } from 'open-design-ui/button';
import type { ScenarioBriefField, ScenarioDefinition, ScenarioStepDefinition } from '../../../shared/scenarios';
import type { PoolItem, PoolRef, ScenarioBundleReceipt, ScenarioRun, ScenarioStepState } from '../../../shared/scenario-runs';
import { FieldInput } from '../components/ui/FormField';
import type { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { uploadLibraryAsset } from '../motion/assetClient';
import { coverUrl as resolveGameCoverUrl, gameApi, genreCovers } from '../motion/game/gameCatalog';
import type { GameCard, GameGenre } from '../../../shared/game-contract';
import type { PoolExportOptions } from './AssetPoolPanel';
import { assetMediaUrl } from '../../../shared/asset-library';
import { scenarioStudio, studioDeliverables } from './scenarioStudios';
import {
  buildCampaignBoardCards,
  parseQuickProductUrl,
  quickUrlSamples,
  resolveCampaignIdentity,
} from './studioShowcaseData';
import type { ScenarioRunApi } from './stepContract';
import { briefPresetsFor } from './steps/briefPresets';
import { PoolItemPreviewDialog, PoolThumb } from './PoolItemPreview';
import { SocialPlatformGlyph } from './steps/SocialPlatformGlyph';
import { productBrief, readProducts, studioUsesProduct, type StudioProduct } from './productLibrary';
import { StudioProductPicker } from './StudioProductPicker';
import {
  consumeAdsStudioSeed,
  peekAdsStudioSeed,
  readRunVisualSeed,
  saveRunVisualSeed,
  type GameDeliverySlotId,
  type PersistedVisualSeed,
} from './adsStudioSeed';
import {
  reportAdsClick,
  reportAdsReferenceUpload,
  reportAdsWorkbenchPageView,
  reportAdsWorkbenchSurfaceShown,
} from './adsTracking';
import {
  COMMERCE_SIZE_SPECS,
  GAME_SIZE_SPECS,
  gameMarketingArtwork,
  platformPreviewFrames,
  type CommerceSizeSpec,
  type GameSizeSpec,
} from './gameMarketingTemplates';

type OpenGameQuickItem = {
  id: string;
  title: string;
  genreZh: string;
  genreEn: string;
  poster: string;
  heroZh: string;
  heroEn: string;
  settingZh: string;
  settingEn: string;
  moodZh: string;
  moodEn: string;
  source?: 'mine' | 'template' | 'preset';
  descriptionZh?: string;
  descriptionEn?: string;
  styleId?: GameVisualStyleId;
  isLiveGame?: boolean;
};

const GAME_GENRE_ZH: Record<GameGenre, string> = {
  shooter: '射击动作',
  platformer: '平台冒险',
  story: '剧情探索',
  casual: '休闲益智',
  racing: '竞速漂移',
  horror: '悬疑恐怖',
  strategy: '策略塔防',
};

const GAME_GENRE_EN: Record<GameGenre, string> = {
  shooter: 'Action Shooter',
  platformer: 'Platformer',
  story: 'Story Adventure',
  casual: 'Casual Puzzle',
  racing: 'Arcade Racing',
  horror: 'Survival Horror',
  strategy: 'Strategy',
};

function mapGameCardToQuickItem(game: GameCard, isZh: boolean): OpenGameQuickItem {
  const zhTitle = game.i18n?.['zh-CN']?.title?.trim();
  const zhDesc = game.i18n?.['zh-CN']?.description?.trim();
  const title = (isZh && zhTitle) || game.title;
  const descZh = zhDesc || game.description || `${title} 实机玩法与核心体验`;
  const descEn = game.description || `${title} core gameplay experience`;
  const resolvedCover =
    resolveGameCoverUrl(game) ?? genreCovers[game.genre] ?? gameMarketingArtwork.monolithCover;
  const styleId: GameVisualStyleId =
    game.setting === 'cyberpunk' || game.setting === 'space' || game.genre === 'racing'
      ? 'cyber-neon'
      : game.setting === 'fantasy' || game.genre === 'casual' || game.style === 'anime'
        ? 'bright-fantasy'
        : game.genre === 'shooter' || game.setting === 'medieval'
          ? 'cinematic-action'
          : 'dark-epic';
  return {
    id: game.id,
    title,
    genreZh: GAME_GENRE_ZH[game.genre] ?? '独立游戏',
    genreEn: GAME_GENRE_EN[game.genre] ?? 'Indie Game',
    poster: resolvedCover,
    heroZh: title,
    heroEn: game.title,
    settingZh: descZh,
    settingEn: descEn,
    moodZh: game.source === 'mine' ? '来自你的游戏工作室创作' : '游戏工作室可玩项目',
    moodEn: game.source === 'mine' ? 'Created in your Game Studio' : 'Playable in Game Studio',
    source: game.source === 'mine' ? 'mine' : 'template',
    descriptionZh: descZh,
    descriptionEn: descEn,
    styleId,
    isLiveGame: true,
  };
}

const OPENGAME_QUICK_GAMES: readonly OpenGameQuickItem[] = [
  {
    id: 'pale-meridian',
    title: 'PALE MERIDIAN',
    genreZh: '暗黑科幻冒险',
    genreEn: 'Dark Sci-Fi',
    poster: gameMarketingArtwork.monolithCover,
    heroZh: '红围巾雪地独行骑士',
    heroEn: 'crimson-scarf lone rider',
    settingZh: '暴雪峡谷与发光黄金巨构',
    settingEn: 'snowy canyon & golden monolith',
    moodZh: '宏大孤寂 · 史诗商店封面',
    moodEn: 'epic atmospheric key art',
  },
  {
    id: 'emberfall',
    title: 'EMBERFALL',
    genreZh: '魂系动作 RPG',
    genreEn: 'Action RPG',
    poster: gameMarketingArtwork.emberfallPromo,
    heroZh: '熔岩巨剑暗黑骑士',
    heroEn: 'molten-blade dark knight',
    settingZh: '火山遗迹与灰烬巨人 Boss',
    settingEn: 'volcanic ruins & ash-golem boss',
    moodZh: '高燃 Boss 战 · 实机商店卖点',
    moodEn: 'intense boss fight showcase',
  },
  {
    id: 'kitefall',
    title: 'KITEFALL',
    genreZh: '浮空岛冒险',
    genreEn: 'Sky Adventure',
    poster: gameMarketingArtwork.kitefallStore,
    heroZh: '御风女剑士与光刃',
    heroEn: 'wind-borne swordswoman',
    settingZh: '金色日落浮空岛与古遗迹',
    settingEn: 'sunlit floating sky islands',
    moodZh: '轻快自由 · 30s 横竖预告片',
    moodEn: 'joyful golden-hour trailer',
  },
  {
    id: 'starfall-moba',
    title: 'STARFALL MOBA',
    genreZh: '竞技试玩买量',
    genreEn: 'Arena Playable',
    poster: gameMarketingArtwork.starfallShot,
    heroZh: '星际英雄小队团战',
    heroEn: 'sci-fi arena squad clash',
    settingZh: '霓虹星陨竞技场',
    settingEn: 'neon starfall battleground',
    moodZh: '3 秒强钩子 · 15s 可玩试玩广告',
    moodEn: '3s hook · 15s playable UA ad',
  },
];

const DEFAULT_GAME_DELIVERY_SLOT_IDS: readonly GameDeliverySlotId[] = [
  'cover',
  'store-shots',
  'promo-video',
  'social',
];

type GameVisualStyleId = 'dark-epic' | 'bright-fantasy' | 'cyber-neon' | 'cinematic-action';

type GameVisualStylePreset = {
  id: GameVisualStyleId;
  zhLabel: string;
  enLabel: string;
  zhMood: string;
  enMood: string;
  cover: string;
  trailer: string;
  combat: string;
  world: string;
  socialX: string;
  socialXhs: string;
  socialTiktok: string;
  bundle: string;
  revive: string;
  result: string;
};

const GAME_VISUAL_STYLES: readonly GameVisualStylePreset[] = [
  {
    id: 'dark-epic',
    zhLabel: '暗黑史诗',
    enLabel: 'Dark Epic',
    zhMood: '冷金光影 · 宏大孤寂',
    enMood: 'cold-gold epic atmosphere',
    cover: gameMarketingArtwork.monolithCover,
    trailer: gameMarketingArtwork.meridianBanner,
    combat: gameMarketingArtwork.meridianSocial,
    world: gameMarketingArtwork.meridianBanner,
    socialX: gameMarketingArtwork.monolithCover,
    socialXhs: gameMarketingArtwork.meridianSocial,
    socialTiktok: gameMarketingArtwork.monolithCover,
    bundle: gameMarketingArtwork.lootboxOffer,
    revive: gameMarketingArtwork.meridianSocial,
    result: gameMarketingArtwork.monolithCover,
  },
  {
    id: 'bright-fantasy',
    zhLabel: '明快奇幻',
    enLabel: 'Bright Fantasy',
    zhMood: '清透日光 · 浮空奇境',
    enMood: 'vivid golden-hour fantasy',
    cover: gameMarketingArtwork.kitefallStore,
    trailer: gameMarketingArtwork.kitefallReel,
    combat: gameMarketingArtwork.kitefallReel,
    world: gameMarketingArtwork.kitefallStore,
    socialX: gameMarketingArtwork.kitefallStore,
    socialXhs: gameMarketingArtwork.kitefallOffer,
    socialTiktok: gameMarketingArtwork.kitefallReel,
    bundle: gameMarketingArtwork.kitefallOffer,
    revive: gameMarketingArtwork.kitefallReel,
    result: gameMarketingArtwork.kitefallStore,
  },
  {
    id: 'cyber-neon',
    zhLabel: '赛博霓虹',
    enLabel: 'Cyber Neon',
    zhMood: '高饱和撞色 · 强买量冲击',
    enMood: 'high-contrast neon UA pop',
    cover: gameMarketingArtwork.starfallShot,
    trailer: gameMarketingArtwork.voidrunnersSocial,
    combat: gameMarketingArtwork.voidrunnersSocial,
    world: gameMarketingArtwork.starfallShot,
    socialX: gameMarketingArtwork.starfallShot,
    socialXhs: gameMarketingArtwork.voidrunnersSocial,
    socialTiktok: gameMarketingArtwork.starfallShot,
    bundle: gameMarketingArtwork.lootboxOffer,
    revive: gameMarketingArtwork.voidrunnersSocial,
    result: gameMarketingArtwork.starfallShot,
  },
  {
    id: 'cinematic-action',
    zhLabel: '电影实机',
    enLabel: 'Cinematic Action',
    zhMood: '硬核动作 · 压迫感构图',
    enMood: 'gritty cinematic combat',
    cover: gameMarketingArtwork.emberfallPromo,
    trailer: gameMarketingArtwork.emberfallCombat,
    combat: gameMarketingArtwork.emberfallCombat,
    world: gameMarketingArtwork.emberfallWorld,
    socialX: gameMarketingArtwork.emberfallPromo,
    socialXhs: gameMarketingArtwork.emberfallCombat,
    socialTiktok: gameMarketingArtwork.emberfallWorld,
    bundle: gameMarketingArtwork.lootboxOffer,
    revive: gameMarketingArtwork.emberfallCombat,
    result: gameMarketingArtwork.emberfallWorld,
  },
];

const GAME_ID_TO_STYLE: Record<string, GameVisualStyleId> = {
  'pale-meridian': 'dark-epic',
  emberfall: 'cinematic-action',
  kitefall: 'bright-fantasy',
  'starfall-moba': 'cyber-neon',
};

type DeliveryLightboxItem = {
  id: string;
  title: string;
  subtitle: string;
  ratio: string;
  img: string;
  phase: 'sample' | 'waiting' | 'making' | 'ready';
  kind: 'store' | 'social' | 'ingame' | 'design';
  platform?: 'x' | 'xiaohongshu' | 'tiktok';
  platformLabel?: string;
  handle?: string;
  copyText?: string;
  tags?: string;
  overlayType?: 'bundle' | 'revive' | 'result';
  isVideo?: boolean;
  videoUrl?: string;
  safeZoneKind?: 'gp-banner' | 'icon-squircle' | 'vertical-cover' | 'hero-16-9' | 'x-16-9' | 'xhs-3-4' | 'tiktok-9-16';
};

type OutputSizePackId = 'single' | 'multi-store' | 'multi-channel';

const AUTOSAVE_DELAY_MS = 800;
const hiddenStudioPresets = new Set(['bf-keyboard', 'design-saas', 'motion-reel', 'gemini-3d', 'inf-review']);
const productFieldIds = new Set(['productName', 'productDescription', 'pageUrl']);
const HANDOFF_POLL_MS = 8000;
const HANDOFF_POLL_LIMIT_MS = 15 * 60 * 1000;

type DeliverableState = 'waiting' | 'making' | 'ready' | 'failed' | 'skipped';

export type ScenarioStudioViewProps = {
  scenario: ScenarioDefinition;
  designEntry?: boolean;
  run: ScenarioRun | null;
  api: ScenarioRunApi;
  toast: Pick<ReturnType<typeof useToast>, 'showToast'> & Partial<Pick<ReturnType<typeof useToast>, 'dismissToast'>>;
  poolItems: PoolItem[];
  onAddPoolItems(items: { ref: PoolRef; label?: string; tags?: string[]; stepId?: string | null; source: PoolItem['source'] }[]): Promise<string[]>;
  onRemovePoolItem(poolItemId: string): Promise<void>;
  onRegisterFlush?(flush: (() => Promise<boolean>) | null): void;
  onOpenDesignProject(id: string): void;
  onOpenMotionProject(id: string): Promise<boolean>;
  onCopyAgentPrompt(customPrompt?: string): Promise<boolean>;
  onRunInSuperAgent?(idea?: string): Promise<{ chatId: string; runId: string | null } | null>;
  onOpenAgentChat?(chatId: string): void;
  onExportBundle(options?: PoolExportOptions): Promise<ScenarioBundleReceipt | null>;
  exportingBundle: boolean;
  onSwitchToManual?: () => void;
  onOpenStepInManual?: (stepId: string) => void;
  onOpenMcp(example?: string): void;
};

function briefText(brief: Record<string, string | string[]> | undefined, id: string) {
  const value = brief?.[id];
  return typeof value === 'string' ? value : '';
}

export function studioInputFields(scenario: ScenarioDefinition): ScenarioBriefField[] {
  return scenario.briefFields.filter(field => field.id !== 'idea' && field.required);
}

function latestIteration(state: ScenarioStepState | undefined) {
  if (!state?.iterations.length) return undefined;
  return state.iterations.find(iteration => iteration.id === state.activeIterationId) ?? state.iterations[state.iterations.length - 1];
}

export function deliverableState(state: ScenarioStepState | undefined): DeliverableState {
  if (state?.status === 'skipped') return 'skipped';
  const iteration = latestIteration(state);
  if (iteration?.job && (iteration.job.state === 'queued' || iteration.job.state === 'running')) return 'making';
  if (iteration?.job?.state === 'failed') return 'failed';
  if (state?.status === 'done' || (iteration && iteration.outputs.length > 0)) return 'ready';
  if (state?.status === 'in-progress') return 'making';
  return 'waiting';
}

type AgentTask = { chatId: string; runId: string | null; state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled' };
const AGENT_POLL_MS = 4000;
const AGENT_TASK_KEY = 'om-studio-agent-task:';
const AGENT_TASK_STATES: readonly AgentTask['state'][] = ['idle', 'running', 'waiting', 'failed', 'cancelled'];
const agentTaskMessages: Record<AgentTask['state'], string> = {
  running: 'Super Agent is making the kit in the background. Each output appears here as soon as it is ready.',
  waiting: 'Super Agent is waiting for you to approve a step.',
  idle: 'Super Agent finished making the kit.',
  failed: 'Super Agent stopped before the kit was finished.',
  cancelled: 'Super Agent stopped before the kit was finished.',
};

export function readAgentTask(runId: string | undefined | null): AgentTask | null {
  if (!runId) return null;
  try {
    const raw = window.localStorage.getItem(AGENT_TASK_KEY + runId);
    if (raw === null) return null;
    const value = JSON.parse(raw);
    if (value && typeof value.chatId === 'string' && AGENT_TASK_STATES.includes(value.state)) {
      return { chatId: value.chatId, runId, state: value.state };
    }
    window.localStorage.removeItem(AGENT_TASK_KEY + runId);
    return null;
  } catch {
    return null;
  }
}

function writeAgentTask(runId: string | null, task: AgentTask): void {
  if (!runId) return;
  try { window.localStorage.setItem(AGENT_TASK_KEY + runId, JSON.stringify(task)); } catch { /* ignore */ }
}

export const restoredStatus = (state: ScenarioStepState | undefined): ScenarioStepState['status'] =>
  latestIteration(state)?.outputs.length ? 'done' : 'todo';

function stepOutputs(step: ScenarioStepDefinition, state: ScenarioStepState | undefined, run: ScenarioRun | null, poolById: Map<string, PoolItem>) {
  const seen = new Set<string>();
  const items: PoolItem[] = [];
  const add = (item: PoolItem | undefined) => { if (item && !seen.has(item.id)) { seen.add(item.id); items.push(item); } };
  for (const iteration of [...(state?.iterations ?? [])].reverse()) {
    for (const output of iteration.outputs) if (output.type === 'pool') add(poolById.get(output.poolItemId));
  }
  for (const item of run?.pool ?? []) if (item.stepId === step.id) add(item);
  const iteration = latestIteration(state);
  const posts = iteration?.outputs.flatMap(output => output.type === 'social' ? output.posts : []) ?? [];
  const scripts = iteration?.outputs.flatMap(output => output.type === 'script' ? [output.text] : []) ?? [];
  const domestic = new Set(['xiaohongshu', 'douyin', 'weibo', 'bilibili', 'wechat']);
  const ordered = posts.map((post, index) => ({ post, index }))
    .sort((a, b) => Number(domestic.has(a.post.platform)) - Number(domestic.has(b.post.platform)) || a.index - b.index)
    .map(entry => entry.post);
  const shown = ordered.length ? items.filter(item => item.kind !== 'text') : items;
  return { items: shown, posts: ordered, scripts: ordered.length ? [] : scripts };
}

/** Curated luxury editorial material tones matching OpenDesign's visual system. */
const BRAND_PRESET_PALETTES: readonly { primary: string; en: string; zh: string }[] = [
  { primary: 'var(--motion-strong)', en: 'Editorial Ivory & Obsidian', zh: '极简象牙白与曜石黑' },
  { primary: 'oklch(0.9 0.06 58)', en: 'Warm Silk Cream', zh: '暖米丝绸色调' },
  { primary: 'oklch(0.67 0.09 54)', en: 'Cognac Leather', zh: '焦糖暖棕色调' },
  { primary: 'oklch(0.71 0.03 256)', en: 'Architectural Slate', zh: '冷调建筑灰蓝' },
  { primary: 'oklch(0.68 0.21 37)', en: 'Ember Vermilion Accent', zh: '炽橙高对比促单色调' },
];

const GAME_DELIVERABLE_SLOTS: readonly {
  zhTitle: string;
  enTitle: string;
  zhQty: string;
  enQty: string;
}[] = [
  { zhTitle: '游戏封面', enTitle: 'Game Covers', zhQty: '全商店 4 尺寸', enQty: '4 store ratios' },
  { zhTitle: '社交媒体图片', enTitle: 'Social Graphics', zhQty: 'X / YouTube / 小红书', enQty: 'Feed & thumb' },
  { zhTitle: '商店截图', enTitle: 'Store Screenshots', zhQty: '实机卖点套图', enQty: 'Feature slides' },
  { zhTitle: '宣传视频', enTitle: 'Promo Videos', zhQty: '20s 横竖预告片', enQty: '20s trailer' },
  { zhTitle: '游戏内优惠', enTitle: 'In-Game Offers', zhQty: '礼包 / 战令 / 活动', enQty: 'Offer visuals' },
];

type BlueprintVariant =
  | 'gp-banner'
  | 'hero-16-9'
  | 'icon-squircle'
  | 'vertical-cover'
  | 'shot-combat'
  | 'shot-world'
  | 'shot-feature'
  | 'video-16-9'
  | 'video-9-16'
  | 'social-x'
  | 'social-xhs'
  | 'social-tiktok'
  | 'offer-vertical'
  | 'offer-banner';

function DeliveryBlueprint({
  variant,
  phase,
  spec,
  isZh,
}: {
  variant: BlueprintVariant;
  phase: 'sample' | 'waiting' | 'making' | 'ready';
  spec?: string;
  isZh: boolean;
}) {
  const showStatus = phase === 'making' || phase === 'waiting';
  const statusText =
    phase === 'making'
      ? isZh ? '正在生成…' : 'Generating…'
      : isZh ? '排队中' : 'Queued';
  const isVideo = variant === 'video-16-9' || variant === 'video-9-16' || variant === 'social-tiktok';
  const isNarrow =
    variant === 'icon-squircle' ||
    variant === 'vertical-cover' ||
    variant === 'video-9-16' ||
    variant === 'social-xhs' ||
    variant === 'social-tiktok' ||
    variant === 'offer-vertical';
  const specLines = spec
    ? isNarrow
      ? spec.split('·').map(part => part.trim()).filter(Boolean)
      : [spec]
    : [];

  return (
    <div className="om-ads-blueprint" data-variant={variant} data-phase={phase} aria-hidden="true">
      {isVideo && (
        <span className="om-ads-blueprint-play">
          <RemixIcon name="play-line" size={14} />
        </span>
      )}
      {specLines.length > 0 && (
        <span className="om-ads-blueprint-spec" lang="en">
          {specLines.map(line => (
            <span key={line} className="om-ads-blueprint-spec-line">{line}</span>
          ))}
        </span>
      )}
      {showStatus && (
        <span className="om-ads-blueprint-status" data-phase={phase}>
          {phase === 'making' && <RemixIcon name="loader-4-line" size={11} className="om-studio-handoff-spin" />}
          <span>{statusText}</span>
        </span>
      )}
    </div>
  );
}

function isGameSeedValue(seed: PersistedVisualSeed | null): boolean {
  return Boolean(seed?.isGameSeed
    || seed?.sourceTemplateId?.startsWith('opengame:')
    || seed?.sourceTemplateId?.startsWith('game-tpl-'));
}

export function ScenarioStudioView({
  scenario,
  designEntry = false,
  run,
  api,
  toast,
  poolItems,
  onAddPoolItems,
  onRemovePoolItem,
  onRegisterFlush,
  onOpenDesignProject,
  onOpenMotionProject,
  onCopyAgentPrompt,
  onRunInSuperAgent,
  onOpenAgentChat,
  onExportBundle,
  exportingBundle,
  onOpenMcp,
}: ScenarioStudioViewProps) {
  const { t, locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith('zh');
  const gameStudioEnabled = !designEntry;
  const studio = scenarioStudio(scenario.id);
  const inputFields = useMemo(() => studioInputFields(scenario), [scenario]);
  const deliverables = useMemo(() => studioDeliverables(scenario), [scenario]);
  const presets = useMemo(() => briefPresetsFor(scenario.id, locale).filter(preset => !hiddenStudioPresets.has(preset.id)), [scenario.id, locale]);
  const poolById = useMemo(() => new Map(poolItems.map(item => [item.id, item])), [poolItems]);
  const references = useMemo(() => poolItems.filter(item => item.stepId === null && !item.tags.includes('product') && (item.source === 'upload' || item.source === 'workspace')), [poolItems]);
  const briefFieldIds = useMemo(() => new Set(scenario.briefFields.map(field => field.id)), [scenario]);
  const usesProduct = studioUsesProduct(briefFieldIds);
  const urlSamples = quickUrlSamples[scenario.id] ?? [];

  const productFor = (brief: Record<string, string | string[]> | undefined) => {
    const name = briefText(brief, 'productName');
    return name ? readProducts().find(product => product.name === name) ?? null : null;
  };
  const [product, setProduct] = useState<StudioProduct | null>(() => usesProduct ? productFor(run?.brief) : null);

  const fieldIds = useMemo(() => {
    const extra = ['salePrice', 'originalPrice', 'promoCode', 'discountPercent', 'cta', 'tone', 'visualStyle', 'voiceStyle', 'codeStyle', 'aspect', 'pageUrl', 'brandName']
      .filter(id => briefFieldIds.has(id));
    return Array.from(new Set(['idea', ...inputFields.map(field => field.id), ...extra]));
  }, [briefFieldIds, inputFields]);

  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fieldIds.map(id => [id, briefText(run?.brief, id)])));
  const [selectedStyleId, setSelectedStyleId] = useState<string>(() => studio.styleOptions[0]?.id ?? '');
  const [quickUrl, setQuickUrl] = useState(() => briefText(run?.brief, 'pageUrl'));

  const [initialSeed] = useState(() =>
    designEntry ? null : (peekAdsStudioSeed(scenario.id) ?? readRunVisualSeed(scenario.id)),
  );

  // Ads Studio State: Brand accent, Delivery View & Live Super Agent Preview
  const [brandAccent, setBrandAccent] = useState<string>(BRAND_PRESET_PALETTES[0].primary);
  const [selectedGameStyleId, setSelectedGameStyleId] = useState<GameVisualStyleId>(() => {
    const matched = OPENGAME_QUICK_GAMES.find(
      g => g.title.toLowerCase() === (initialSeed?.brand ?? '').toLowerCase(),
    );
    return (matched && GAME_ID_TO_STYLE[matched.id]) || 'dark-epic';
  });
  const [showSpecDrawer, setShowSpecDrawer] = useState(false);
  const [previewDeliveryItem, setPreviewDeliveryItem] = useState<DeliveryLightboxItem | null>(null);
  const [previewLightboxMode, setPreviewLightboxMode] = useState<'steam' | 'taptap' | 'social' | 'safezone' | 'raw'>('steam');
  const [lightboxStoreIdx, setLightboxStoreIdx] = useState(0);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<'all' | GameDeliverySlotId>('all');
  const [selectedExportChannels, setSelectedExportChannels] = useState<string[]>([
    'steam',
    'taptap',
    'app-store',
    'social',
  ]);
  const agentTextareaRef = useRef<HTMLTextAreaElement>(null);
  const lastNoticeToastIdRef = useRef<number | null>(null);
  const showSingleToast = useCallback(
    (message: string, tone: 'info' | 'error' = 'info') => {
      if (lastNoticeToastIdRef.current !== null) {
        toast.dismissToast?.(lastNoticeToastIdRef.current);
      }
      lastNoticeToastIdRef.current = toast.showToast(message, tone, 'feedback');
    },
    [toast],
  );
  const [visualSeed, setVisualSeed] = useState<PersistedVisualSeed | null>(initialSeed);
  const [sourceMode, setSourceMode] = useState<'upload' | 'url' | 'game'>(() => {
    if (isGameSeedValue(initialSeed)) return 'game';
    if (initialSeed && 'url' in initialSeed && initialSeed.url) return 'url';
    return usesProduct ? 'upload' : 'url';
  });
  const [syncedGameCards, setSyncedGameCards] = useState<GameCard[]>([]);
  const [syncingOpenGames, setSyncingOpenGames] = useState(false);
  const [showAllOpenGames, setShowAllOpenGames] = useState(false);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(() => {
    if (initialSeed?.sourceTemplateId?.startsWith('opengame:')) {
      return initialSeed.sourceTemplateId.slice('opengame:'.length);
    }
    if (!isGameSeedValue(initialSeed)) return null;
    const matched = OPENGAME_QUICK_GAMES.find(
      g => g.title.toLowerCase() === (initialSeed?.brand ?? '').toLowerCase(),
    );
    return matched?.id ?? OPENGAME_QUICK_GAMES[0].id;
  });
  const [gameHero, setGameHero] = useState(() => (isZh ? OPENGAME_QUICK_GAMES[0].heroZh : OPENGAME_QUICK_GAMES[0].heroEn));
  const [gameSetting, setGameSetting] = useState(() => (isZh ? OPENGAME_QUICK_GAMES[0].settingZh : OPENGAME_QUICK_GAMES[0].settingEn));
  const [gameMood, setGameMood] = useState(() => (isZh ? OPENGAME_QUICK_GAMES[0].moodZh : OPENGAME_QUICK_GAMES[0].moodEn));
  const [outputSizePack, setOutputSizePack] = useState<OutputSizePackId>(() =>
    isGameSeedValue(initialSeed) ? 'multi-store' : 'single',
  );
  const [selectedGameSpecId, setSelectedGameSpecId] = useState<GameSizeSpec['id']>(() => {
    const specId = initialSeed?.preselectedSpecId;
    if (specId && GAME_SIZE_SPECS.some(s => s.id === specId)) {
      return specId as GameSizeSpec['id'];
    }
    return 'bundle-popup';
  });
  const [selectedGameSlots, setSelectedGameSlots] = useState<GameDeliverySlotId[]>(() => [
    ...DEFAULT_GAME_DELIVERY_SLOT_IDS,
  ]);
  const [selectedCommerceSpecId, setSelectedCommerceSpecId] = useState<CommerceSizeSpec['id']>('social-feed');
  const [showOfferFields, setShowOfferFields] = useState(false);
  const [previewPoolItem, setPreviewPoolItem] = useState<PoolItem | null>(null);
  const [agentChatInput, setAgentChatInput] = useState('');
  const [demoRunStep, setDemoRunStep] = useState<number | null>(null);
  const demoTimersRef = useRef<number[]>([]);
  const storePreviewRef = useRef<HTMLElement>(null);
  const socialPreviewRef = useRef<HTMLElement>(null);
  const shotsPreviewRef = useRef<HTMLElement>(null);
  const videoPreviewRef = useRef<HTMLElement>(null);
  const offersPreviewRef = useRef<HTMLElement>(null);

  const dirty = useRef(new Set<string>());
  const latest = useRef(values);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [making, setMaking] = useState(false);
  const [handedOffAt, setHandedOffAt] = useState<number | null>(null);
  const [agentTask, setAgentTask] = useState<AgentTask | null>(() => readAgentTask(run?.id));
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const trackedScenarioRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      for (const id of demoTimersRef.current) window.clearTimeout(id);
      demoTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (trackedScenarioRef.current === scenario.id) return;
    trackedScenarioRef.current = scenario.id;
    reportAdsWorkbenchPageView(scenario.id, Boolean(run));
  }, [scenario.id, run]);

  useEffect(() => {
    if (designEntry) return;
    setBrandAccent(BRAND_PRESET_PALETTES[0].primary);

    const seed = consumeAdsStudioSeed(scenario.id);
    if (!seed) {
      const existingSeed = readRunVisualSeed(scenario.id);
      setVisualSeed(existingSeed);
      return;
    }

    const patch: Record<string, string> = {};
    if (isGameSeedValue(seed)) {
      setSourceMode('game');
      const matchedGame =
        OPENGAME_QUICK_GAMES.find(g => g.title.toLowerCase() === (seed.brand ?? '').toLowerCase()) ??
        OPENGAME_QUICK_GAMES[0];
      setSelectedGameId(matchedGame.id);
      setGameHero(isZh ? matchedGame.heroZh : matchedGame.heroEn);
      setGameSetting(isZh ? matchedGame.settingZh : matchedGame.settingEn);
      setGameMood(isZh ? matchedGame.moodZh : matchedGame.moodEn);
      setOutputSizePack(
        seed.sizePack === 'multi-channel' ? 'multi-channel' : 'multi-store',
      );
      setSelectedGameSlots(
        seed.targetDeliverySlot === 'in-game-offers'
          ? [...DEFAULT_GAME_DELIVERY_SLOT_IDS, 'in-game-offers']
          : [...DEFAULT_GAME_DELIVERY_SLOT_IDS],
      );
      if (seed.targetDeliverySlot) {
        setActiveCategoryFilter(seed.targetDeliverySlot);
        if (seed.preselectedSpecId && GAME_SIZE_SPECS.some(s => s.id === seed.preselectedSpecId)) {
          setSelectedGameSpecId(seed.preselectedSpecId as GameSizeSpec['id']);
        }
      }
    } else if (seed.url) {
      setQuickUrl(seed.url);
      setSourceMode('url');
      const parsed = parseQuickProductUrl(seed.url, scenario.id, isZh);
      if (parsed) Object.assign(patch, parsed.patch);
      setOutputSizePack(seed.sizePack === 'multi-channel' ? 'multi-channel' : 'single');
    } else {
      setSourceMode(usesProduct ? 'upload' : 'url');
      setOutputSizePack(
        seed.sizePack === 'multi-store' || seed.sizePack === 'multi-channel'
          ? seed.sizePack
          : 'single',
      );
    }
    setShowOfferFields(false);
    if (seed.brand) {
      if (briefFieldIds.has('productName')) patch.productName = seed.brand;
      if (briefFieldIds.has('brandName')) patch.brandName = seed.brand;
      if (briefFieldIds.has('personaName')) patch.personaName = seed.brand;
    }
    if (seed.idea) {
      if (briefFieldIds.has('idea')) patch.idea = seed.idea;
      else if (briefFieldIds.has('productDescription')) patch.productDescription = seed.idea;
    }
    if (seed.salePrice && briefFieldIds.has('salePrice')) patch.salePrice = seed.salePrice;
    if (seed.originalPrice && briefFieldIds.has('originalPrice')) patch.originalPrice = seed.originalPrice;
    if (seed.promoCode && briefFieldIds.has('promoCode')) patch.promoCode = seed.promoCode;

    if (Object.keys(patch).length > 0) {
      update(patch);
    }
    if (seed.uploadedReference) {
      const { reference, name } = seed.uploadedReference;
      void (async () => {
        try {
          const ensured = await api.ensureRun();
          const alreadyInPool = ensured.pool.some(
            item => item.ref.type === 'asset' && item.ref.assetId === reference.assetId && item.ref.versionId === reference.versionId,
          );
          if (!alreadyInPool) {
            await onAddPoolItems([
              {
                ref: { type: 'asset', assetId: reference.assetId, versionId: reference.versionId },
                label: name,
                tags: ['product'],
                stepId: null,
                source: 'upload',
              },
            ]);
          }
        } catch {
          // Ignore if run creation fails on mount; user can still upload manually
        }
      })();
    }
    const nextVisual: PersistedVisualSeed | null =
      seed.isGameSeed || seed.sourceTemplatePoster || seed.sourceTemplateId || seed.customProductPreview || seed.targetDeliverySlot
        ? {
            sourceTemplateId: seed.sourceTemplateId,
            sourceTemplateTitle: seed.sourceTemplateTitle,
            sourceTemplatePoster: seed.sourceTemplatePoster,
            customProductPreview: seed.customProductPreview,
            brand: seed.brand,
            isGameSeed: seed.isGameSeed,
            targetDeliverySlot: seed.targetDeliverySlot,
            preselectedSpecId: seed.preselectedSpecId,
          }
        : null;
    setVisualSeed(nextVisual);
    saveRunVisualSeed(scenario.id, nextVisual);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [designEntry, scenario.id]);

  const runIdRef = useRef(run?.id ?? null);
  useEffect(() => {
    const previous = runIdRef.current;
    runIdRef.current = run?.id ?? null;
    if (!previous || !run || previous === run.id) return;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    dirty.current.clear();
    const reset = Object.fromEntries(fieldIds.map(id => [id, briefText(run.brief, id)]));
    latest.current = reset;
    setValues(reset);
    setHandedOffAt(null);
    setAgentTask(readAgentTask(run.id));
    if (usesProduct) setProduct(productFor(run.brief));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldIds, run]);

  useEffect(() => {
    setValues(previous => {
      const next = { ...previous };
      for (const id of fieldIds) if (!dirty.current.has(id) && run?.brief?.[id] !== undefined) next[id] = briefText(run.brief, id);
      latest.current = next;
      return next;
    });
  }, [fieldIds, run?.brief]);

  const pendingSave = useRef<Promise<boolean> | null>(null);
  const flush = useCallback((): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (pendingSave.current) return pendingSave.current.then(ok => (ok && dirty.current.size ? flushRef.current() : ok));
    if (!dirty.current.size) return Promise.resolve(true);
    const save = async () => {
      try {
        while (dirty.current.size) {
          const patch = Object.fromEntries([...dirty.current].map(id => [id, latest.current[id] ?? '']));
          await api.mutate('studio-brief', 'update_brief', { brief: patch });
          for (const id of Object.keys(patch)) if (latest.current[id] === patch[id]) dirty.current.delete(id);
        }
        return true;
      } catch {
        return false;
      }
    };
    pendingSave.current = save().finally(() => { pendingSave.current = null; });
    return pendingSave.current;
  }, [api]);

  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    onRegisterFlush?.(async () => {
      const synced = await productSyncRef.current();
      return synced && flushRef.current();
    });
    return () => onRegisterFlush?.(null);
  }, [onRegisterFlush]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); if (dirty.current.size) void flushRef.current(); }, []);

  const update = (patch: Record<string, string>) => {
    for (const id of Object.keys(patch)) {
      if (briefFieldIds.has(id)) dirty.current.add(id);
    }
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setValues(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
  };

  useEffect(() => {
    if (handedOffAt === null) return;
    const id = setInterval(() => {
      if (Date.now() - handedOffAt > HANDOFF_POLL_LIMIT_MS) { clearInterval(id); return; }
      void api.refresh().catch(() => {});
    }, HANDOFF_POLL_MS);
    return () => clearInterval(id);
  }, [api, handedOffAt]);

  const agentWorking = agentTask?.state === 'running' || agentTask?.state === 'waiting';

  useEffect(() => {
    if (!agentWorking) return;
    const id = setInterval(() => void api.refresh().catch(() => {}), AGENT_POLL_MS);
    return () => clearInterval(id);
  }, [agentWorking, api]);

  const chosen = deliverables.filter(step => run?.steps[step.id]?.status !== 'skipped');
  const chosenStepIds = useMemo(() => new Set(chosen.map(step => step.id)), [chosen]);

  const toggleDeliverable = async (stepId: string, include: boolean) => {
    if (toggling) return;
    if (!include && chosen.length <= 1) {
      toast.showToast(t('Keep at least one output'), 'error', 'feedback');
      return;
    }
    setToggling(stepId);
    try {
      await api.ensureRun();
      await api.mutate(`studio-output:${stepId}:${include ? 'on' : 'off'}`, 'update_step', {
        stepId,
        status: include ? restoredStatus(run?.steps[stepId]) : 'skipped',
      });
    } catch {
      // handled
    } finally {
      setToggling(null);
    }
  };

  const poolRef = useRef(poolItems);
  poolRef.current = poolItems;
  const productSync = useRef<Promise<boolean>>(Promise.resolve(true));
  const productSyncRef = useRef(async () => true);

  const selectProduct = (next: StudioProduct) => {
    setProduct(next);
    update(productBrief(next, briefFieldIds));
    productSync.current = productSync.current.then(() => syncProductPhotos(next));
    return productSync.current;
  };
  productSyncRef.current = async () => {
    if (await productSync.current) return true;
    if (!product) return true;
    productSync.current = syncProductPhotos(product);
    return productSync.current;
  };
  const syncProductPhotos = async (next: StudioProduct) => {
    let poolItems = poolRef.current;
    try { poolItems = (await api.ensureRun()).pool; } catch { /* fallback */ }
    const known = new Set(poolItems.flatMap(item => item.ref.type === 'asset' ? [item.ref.assetId + '/' + item.ref.versionId] : []));
    const keep = new Set(next.images.map(image => image.assetId + '/' + image.versionId));
    const latestRun = await api.ensureRun().catch(() => run);
    const usedAsOutput = new Set(Object.values(latestRun?.steps ?? {}).flatMap(state =>
      state.iterations.flatMap(iteration => [
        ...iteration.outputs.flatMap(output => output.type === 'pool' ? [output.poolItemId] : output.type === 'social' ? output.posts.flatMap(post => post.mediaPoolItemIds) : []),
        ...iteration.inputs,
      ])));
    const stale = poolItems.filter(item => item.tags.includes('product') && item.stepId === null && !usedAsOutput.has(item.id)
      && !(item.ref.type === 'asset' && keep.has(item.ref.assetId + '/' + item.ref.versionId)));
    const items = next.images
      .filter(image => !known.has(image.assetId + '/' + image.versionId))
      .map(image => ({ ref: { type: 'asset' as const, assetId: image.assetId, versionId: image.versionId }, label: `${next.name} · ${image.name}`, tags: ['product'], stepId: null, source: 'upload' as const }));
    if (!items.length && !stale.length) return true;
    try {
      await api.ensureRun();
      for (const item of stale) await onRemovePoolItem(item.id);
      if (items.length) await onAddPoolItems(items);
      return true;
    } catch {
      toast.showToast(t('Could not add the product photos'), 'error', 'feedback');
      return false;
    }
  };

  const refreshOpenGames = useCallback(
    async (notify = false) => {
      if (!gameStudioEnabled) return;
      setSyncingOpenGames(true);
      try {
        const res = await gameApi.catalog();
        const rawGames = Array.isArray(res?.games) ? res.games : [];
        const sorted = [...rawGames].sort((a, b) => {
          const rank = (g: GameCard) => (g.source === 'mine' ? 0 : g.source === 'template' ? 1 : 2);
          const diff = rank(a) - rank(b);
          if (diff !== 0) return diff;
          return (b.updatedAt || '').localeCompare(a.updatedAt || '');
        });
        setSyncedGameCards(sorted);
        if (notify) {
          const mineCount = sorted.filter(g => g.source === 'mine').length;
          showSingleToast(
            mineCount > 0
              ? isZh
                ? `已同步游戏工作室 ${sorted.length} 款作品（含你的 ${mineCount} 款创作）`
                : `Synced ${sorted.length} games (${mineCount} created by you)`
              : isZh
                ? `已同步游戏工作室 ${sorted.length} 款可玩作品`
                : `Synced ${sorted.length} games from Game Studio`,
            'info',
          );
        }
      } catch {
        if (notify) {
          showSingleToast(
            isZh ? '暂未连接到游戏工作室服务，已显示本地示例' : 'Game Studio service unavailable — showing samples',
            'info',
          );
        }
      } finally {
        setSyncingOpenGames(false);
      }
    },
    [gameStudioEnabled, isZh, showSingleToast],
  );

  useEffect(() => {
    if (!gameStudioEnabled) return;
    void refreshOpenGames(false);
    const onFocus = () => {
      void refreshOpenGames(false);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [gameStudioEnabled, refreshOpenGames]);

  const openGameChoices = useMemo<readonly OpenGameQuickItem[]>(() => {
    if (syncedGameCards.length === 0) return OPENGAME_QUICK_GAMES;
    return syncedGameCards.map(card => mapGameCardToQuickItem(card, isZh));
  }, [isZh, syncedGameCards]);

  // Keep selectedGameId and cover artwork aligned with the persisted run brand (or top synced game) after load/reload
  useEffect(() => {
    if (syncedGameCards.length === 0) return;
    const savedBrand = (values.brandName?.trim() || values.productName?.trim() || visualSeed?.brand?.trim() || '').toLowerCase();
    const byId = selectedGameId ? openGameChoices.find(g => g.id === selectedGameId) : undefined;
    const byBrand = savedBrand
      ? openGameChoices.find(
          g => g.title.toLowerCase() === savedBrand || g.heroEn.toLowerCase() === savedBrand,
        )
      : undefined;
    const matched = byId ?? byBrand ?? (!savedBrand ? openGameChoices[0] : undefined);
    if (matched && matched.id !== selectedGameId) {
      setSelectedGameId(matched.id);
      if (matched.styleId) setSelectedGameStyleId(matched.styleId);
    }
  }, [openGameChoices, selectedGameId, syncedGameCards.length, values.brandName, values.productName, visualSeed?.brand]);

  const myCreatedGamesCount = useMemo(
    () => syncedGameCards.filter(g => g.source === 'mine').length,
    [syncedGameCards],
  );

  const visibleOpenGames = useMemo(
    () => (showAllOpenGames ? openGameChoices : openGameChoices.slice(0, 4)),
    [openGameChoices, showAllOpenGames],
  );

  const applyOpenGamePreset = (game: OpenGameQuickItem) => {
    setSelectedGameId(game.id);
    if (game.styleId) {
      setSelectedGameStyleId(game.styleId);
    } else if (GAME_ID_TO_STYLE[game.id]) {
      setSelectedGameStyleId(GAME_ID_TO_STYLE[game.id]);
    }
    const heroText = isZh ? game.heroZh : game.heroEn;
    const settingText = isZh ? game.settingZh : game.settingEn;
    const moodText = isZh ? game.moodZh : game.moodEn;
    setGameHero(heroText);
    setGameSetting(settingText);
    setGameMood(moodText);
    setOutputSizePack('multi-store');
    const composedIdea = game.isLiveGame
      ? isZh
        ? `${game.title}（${game.genreZh}）：${game.descriptionZh || settingText}`
        : `${game.title} (${game.genreEn}): ${game.descriptionEn || settingText}`
      : isZh
        ? `${game.title}（${game.genreZh}）：主角 ${heroText}，场景 ${settingText}，氛围 ${moodText}；一次输出全商店比例（1024×500 / 462×174 / 1:1 / 9:16）。`
        : `${game.title} (${game.genreEn}): hero ${heroText}, setting ${settingText}, mood ${moodText}; generate all store ratios (1024×500, 462×174, 1:1, 9:16).`;
    const patch: Record<string, string> = { idea: composedIdea };
    if (briefFieldIds.has('productName')) patch.productName = game.title;
    if (briefFieldIds.has('brandName')) patch.brandName = game.title;
    if (briefFieldIds.has('personaName')) patch.personaName = game.title;
    update(patch);
    const nextVisual: PersistedVisualSeed = {
      sourceTemplateId: `opengame:${game.id}`,
      sourceTemplateTitle: game.title,
      sourceTemplatePoster: game.poster,
      customProductPreview: game.isLiveGame ? game.poster : undefined,
      brand: game.title,
    };
    setVisualSeed(nextVisual);
    saveRunVisualSeed(scenario.id, nextVisual);
    reportAdsClick('ads_workbench', 'reference_source_select', {
      sceneId: scenario.id,
      filterValue: game.isLiveGame ? 'opengame' : 'preset-game',
    });
    showSingleToast(
      isZh ? `已同步「${game.title}」游戏素材` : `Synced "${game.title}" assets from OpenGame`,
      'info',
    );
  };

  const syncGameBlanksToIdea = (nextHero: string, nextSetting: string, nextMood: string) => {
    const title = customBrandLabel || 'GAME';
    const pieces = [
      nextHero ? (isZh ? `主角：${nextHero}` : `Hero: ${nextHero}`) : '',
      nextSetting ? (isZh ? `场景：${nextSetting}` : `Setting: ${nextSetting}`) : '',
      nextMood ? (isZh ? `氛围：${nextMood}` : `Mood: ${nextMood}`) : '',
    ].filter(Boolean);
    if (pieces.length) {
      update({ idea: `${title} — ${pieces.join(' · ')}` });
    }
  };

  const applyFirstPreset = () => {
    const preset = presets[0];
    if (!preset) return;
    update(Object.fromEntries(
      Object.entries(preset.values).filter((entry): entry is [string, string] =>
        typeof entry[1] === 'string' && !(product && productFieldIds.has(entry[0])),
      ),
    ));
    toast.showToast(isZh ? `已载入品牌示例「${preset.label}」` : `Loaded sample "${preset.label}"`, 'info', 'feedback');
  };

  const handleImportUrl = (overrideUrl?: string) => {
    const targetUrl = (overrideUrl ?? quickUrl).trim();
    if (!targetUrl) return;
    setQuickUrl(targetUrl);
    const parsed = parseQuickProductUrl(targetUrl, scenario.id, isZh);
    if (!parsed) {
      toast.showToast(isZh ? '请输入有效的商品或官网链接' : 'Please enter a valid URL', 'error', 'feedback');
      return;
    }
    update(parsed.patch);
    toast.showToast(
      parsed.isSample
        ? (isZh ? `已填入示例商品「${parsed.patch.productName ?? targetUrl}」` : `Filled sample brief for ${parsed.patch.productName ?? targetUrl}`)
        : (isZh ? '已保存链接，生成时将交由 Agent 自动读取' : 'URL saved — Agent will read it when generating'),
      'info',
      'feedback',
    );
  };

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.showToast(isZh ? `已复制「${label}」文案` : `Copied ${label} copy`, 'info', 'feedback');
      } catch {
        toast.showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
      }
    },
    [isZh, t, toast],
  );

  // Build live Ads Studio Campaign Board cards
  const customBrandLabel = values.productName?.trim() || values.brandName?.trim() || values.personaName?.trim() || visualSeed?.brand || '';
  const selectedStyleOption = studio.styleOptions.find(opt => opt.id === selectedStyleId);
  const uploadedProductPhoto = product?.images[0]
    ? assetMediaUrl(product.images[0].assetId, product.images[0].versionId)
    : null;
  const isGameMode = sourceMode === 'game';

  const liveContext = useMemo(() => ({
    brand: customBrandLabel || undefined,
    idea: values.idea?.trim() || undefined,
    salePrice: values.salePrice?.trim() || undefined,
    originalPrice: values.originalPrice?.trim() || undefined,
    promoCode: values.promoCode?.trim() || undefined,
    cta: values.cta?.trim() || undefined,
    styleLabel: selectedStyleOption ? (isZh ? selectedStyleOption.zhLabel : selectedStyleOption.label) : undefined,
    isGame: isGameMode,
    sourceTemplateId: visualSeed?.sourceTemplateId,
    sourceTemplatePoster: visualSeed?.sourceTemplatePoster,
    sourceTemplateTitle: visualSeed?.sourceTemplateTitle,
    customProductPreview: uploadedProductPhoto ?? visualSeed?.customProductPreview ?? null,
  }), [
    customBrandLabel,
    isGameMode,
    isZh,
    selectedStyleOption,
    uploadedProductPhoto,
    values.cta,
    values.idea,
    values.originalPrice,
    values.promoCode,
    values.salePrice,
    visualSeed?.customProductPreview,
    visualSeed?.sourceTemplateId,
    visualSeed?.sourceTemplatePoster,
    visualSeed?.sourceTemplateTitle,
  ]);

  const rawCards = useMemo(
    () => buildCampaignBoardCards(scenario.id, isZh, liveContext),
    [isZh, liveContext, scenario.id],
  );

  const campaignIdentity = useMemo(
    () => resolveCampaignIdentity(scenario.id, isZh, liveContext, brandAccent),
    [brandAccent, isZh, liveContext, scenario.id],
  );

  // Filter board preview cards by chosen deliverable steps
  const boardCards = useMemo(() => {
    return rawCards.filter(card => chosenStepIds.has(card.stepId));
  }, [chosenStepIds, rawCards]);

  // Real generated outputs from backend (surfaced cleanly inside the top Draft popover)
  const realOutputsByStep = useMemo(() => {
    return deliverables.flatMap(step => {
      const out = stepOutputs(step, run?.steps[step.id], run, poolById);
      if (!out.items.length && !out.posts.length && !out.scripts.length) return [];
      return [{ step, ...out }];
    });
  }, [deliverables, poolById, run]);
  const hasRealOutputs = realOutputsByStep.length > 0;

  const makeKit = async (overrideIdea?: string) => {
    if (making || agentWorking) return;
    const freshValues: Record<string, string> = {
      ...latest.current,
      ...(overrideIdea !== undefined ? { idea: overrideIdea } : {}),
    };
    if (isGameMode && !(freshValues.idea ?? '').trim()) {
      const selectedGame =
        openGameChoices.find(g => g.id === selectedGameId) ??
        OPENGAME_QUICK_GAMES.find(g => g.id === selectedGameId) ??
        openGameChoices[0];
      const fallbackGameTitle =
        freshValues.productName?.trim() ||
        freshValues.brandName?.trim() ||
        freshValues.personaName?.trim() ||
        visualSeed?.brand ||
        selectedGame.title;
      const fallbackGameIdea = isZh
        ? `${fallbackGameTitle}（${selectedGame.genreZh}）全套游戏宣发物料`
        : `${fallbackGameTitle} (${selectedGame.genreEn}) full game launch marketing kit`;
      freshValues.idea = fallbackGameIdea;
      update({ idea: fallbackGameIdea });
    }
    if (usesProduct && !(freshValues.productName ?? '').trim()) {
      toast.showToast(t('Choose or add a product first'), 'error', 'feedback');
      return;
    }
    const freshMissing = [{ id: 'idea', label: 'Core idea' }, ...inputFields].filter(
      field => !(freshValues[field.id] ?? '').trim(),
    );
    if (freshMissing.length) {
      toast.showToast(t('Fill in {field} first', { field: t(freshMissing[0].label) }), 'error', 'feedback');
      return;
    }
    setMaking(true);
    try {
      if (!(await productSyncRef.current())) return;
      if (!(await flush())) {
        toast.showToast(t('Could not save brief revision.'), 'error', 'feedback');
        return;
      }
      const activeGameSpec = GAME_SIZE_SPECS.find(s => s.id === selectedGameSpecId) ?? GAME_SIZE_SPECS[0];
      const activeCommerceSpec = COMMERCE_SIZE_SPECS.find(s => s.id === selectedCommerceSpecId) ?? COMMERCE_SIZE_SPECS[0];
      const packSpec = isGameMode
        ? outputSizePack === 'multi-store'
          ? isZh
            ? '【输出尺寸规格】全套 5 规格打包：礼包弹窗(3:4 底部中央留空UI)、复活弹窗(3:4 中央留空UI)、结算界面(9:16 上半留空数据)、商店图标(1:1 纯色易抠背景)、活动横幅(16:9 一侧留空文案)。'
            : '[Output Specs] All 5 game placements: Bundle Popup (3:4), Revive Popup (3:4), Result Screen (9:16), Shop Icon (1:1 solid bg), Event Banner (16:9).'
          : isZh
            ? `【输出尺寸规格】${activeGameSpec.zhTitle} · ${activeGameSpec.ratio}（${activeGameSpec.zhDesc}）。`
            : `[Output Spec] ${activeGameSpec.enTitle} · ${activeGameSpec.ratio} (${activeGameSpec.enDesc}).`
        : outputSizePack === 'multi-channel'
          ? isZh
            ? '【输出尺寸规格】全渠道 3 尺寸打包：官网横幅(16:9 一侧留空文案)、种草主图(3:4 底部中央留空标题)、竖屏投流(9:16 上下避让交互 UI)。'
            : '[Output Specs] All 3 channel ratios: Web Hero (16:9), Social Feed (3:4), Vertical Reel (9:16).'
          : isZh
            ? `【输出尺寸规格】${activeCommerceSpec.zhTitle} · ${activeCommerceSpec.ratio}（${activeCommerceSpec.zhDesc}）。`
            : `[Output Spec] ${activeCommerceSpec.enTitle} · ${activeCommerceSpec.ratio} (${activeCommerceSpec.enDesc}).`;
      const gameDeliverableSpec = isGameMode
        ? (() => {
            const labels = deliverables
              .map((step, idx) => ({ step, slot: GAME_DELIVERABLE_SLOTS[idx % GAME_DELIVERABLE_SLOTS.length] }))
              .filter(({ step }) => chosenStepIds.has(step.id))
              .map(({ slot }) => (isZh ? slot.zhTitle : slot.enTitle));
            return labels.length
              ? isZh
                ? `【游戏宣发交付清单】${labels.join('、')}。`
                : `[Game Deliverables] ${labels.join(', ')}.`
              : '';
          })()
        : '';
      const effectiveIdea = [freshValues.idea?.trim(), gameDeliverableSpec, packSpec].filter(Boolean).join('\n');
      if (onRunInSuperAgent) {
        const started = await onRunInSuperAgent(effectiveIdea);
        if (started) {
          reportAdsClick('ads_workbench', 'create_asset', { sceneId: scenario.id });
          const task: AgentTask = { chatId: started.chatId, runId: started.runId, state: 'running' };
          writeAgentTask(task.runId, task);
          if (!runIdRef.current || !task.runId || runIdRef.current === task.runId) {
            setAgentTask(task);
            setHandedOffAt(null);
          }
        }
        return;
      }
      if (await onCopyAgentPrompt(effectiveIdea)) {
        reportAdsClick('ads_workbench', 'create_asset', { sceneId: scenario.id });
        setHandedOffAt(Date.now());
      }
    } finally {
      setMaking(false);
    }
  };

  const realOutputCount = useMemo(
    () => realOutputsByStep.reduce((sum, entry) => sum + entry.items.length + entry.posts.length + entry.scripts.length, 0),
    [realOutputsByStep],
  );

  const activeOpenGame = useMemo(
    () =>
      openGameChoices.find(g => g.id === selectedGameId) ??
      OPENGAME_QUICK_GAMES.find(g => g.id === selectedGameId) ??
      openGameChoices[0],
    [openGameChoices, selectedGameId],
  );
  const baseVisualStyle = useMemo(
    () => GAME_VISUAL_STYLES.find(s => s.id === selectedGameStyleId) ?? GAME_VISUAL_STYLES[0],
    [selectedGameStyleId],
  );

  const activeGameTitle = customBrandLabel || activeOpenGame.title;
  const activeGameSlug = activeGameTitle.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'palemeridian';
  const seededTemplateVisual =
    uploadedProductPhoto ||
    visualSeed?.customProductPreview ||
    (visualSeed?.sourceTemplateId ? visualSeed.sourceTemplatePoster : null) ||
    null;
  const primaryGameVisual =
    seededTemplateVisual ||
    (activeOpenGame.isLiveGame ? activeOpenGame.poster : baseVisualStyle.cover);

  const activeVisualStyle = useMemo<GameVisualStylePreset>(() => {
    const overrideVisual =
      seededTemplateVisual || (activeOpenGame.isLiveGame ? activeOpenGame.poster : null);
    if (overrideVisual) {
      return {
        ...baseVisualStyle,
        cover: overrideVisual,
        trailer: overrideVisual,
        combat: overrideVisual,
        world: overrideVisual,
        socialX: overrideVisual,
        socialXhs: overrideVisual,
        socialTiktok: overrideVisual,
        bundle: overrideVisual,
        revive: overrideVisual,
        result: overrideVisual,
      };
    }
    return baseVisualStyle;
  }, [activeOpenGame.isLiveGame, activeOpenGame.poster, baseVisualStyle, seededTemplateVisual]);

  // 4 core + 1 optional game marketing categories in publishing workflow order
  const deliverySlots = useMemo(() => {
    const baseSlots = isGameMode
      ? [
          {
            id: 'cover',
            zh: '封面与图标',
            en: 'Covers & Icon',
            specZh: '1024×500 · 16:9 · 1:1 · 2:3 全商店比例',
            specEn: '1024×500 · 16:9 · 1:1 · 2:3 store ratios',
            qtyZh: '4 张',
            qtyEn: '4',
            thumb: primaryGameVisual,
            section: 'cover' as const,
            stepId: deliverables[0]?.id,
          },
          {
            id: 'store-shots',
            zh: '商店截图',
            en: 'Store Shots',
            specZh: '1920×1080 高清实机与卖点套图',
            specEn: '1080p gameplay & feature shots',
            qtyZh: '3 张',
            qtyEn: '3',
            thumb: activeVisualStyle.combat,
            section: 'store-shots' as const,
            stepId: deliverables[1]?.id,
          },
          {
            id: 'promo-video',
            zh: '宣传视频',
            en: 'Promo Video',
            specZh: '30s 横屏预告 · 15s 竖屏买量',
            specEn: '30s trailer · 15s vertical ad',
            qtyZh: '2 条',
            qtyEn: '2',
            thumb: activeVisualStyle.trailer,
            section: 'promo-video' as const,
            stepId: deliverables[Math.min(3, deliverables.length - 1)]?.id,
          },
          {
            id: 'social',
            zh: '社媒素材',
            en: 'Social Kit',
            specZh: 'X · 小红书 · 抖音 配图与文案',
            specEn: 'X · XHS · TikTok art & copy',
            qtyZh: '3 套',
            qtyEn: '3',
            thumb: activeVisualStyle.socialXhs,
            section: 'social' as const,
            stepId: deliverables[deliverables.length - 1]?.id,
          },
          {
            id: 'in-game-offers',
            zh: '游戏内优惠',
            en: 'In-Game Offers',
            specZh: '首充礼包 · 赛季战令 · 限时活动',
            specEn: 'Starter pack · pass · event art',
            qtyZh: '可选',
            qtyEn: 'Opt',
            thumb: activeVisualStyle.bundle,
            section: 'in-game-offers' as const,
            stepId: deliverables[Math.min(2, deliverables.length - 1)]?.id,
          },
        ]
      : deliverables.slice(0, 5).map((step, idx) => ({
          id: step.id,
          zh: t(step.title),
          en: t(step.title),
          specZh: studio.deliverableMeta[step.id]?.zhQuantity ?? '',
          specEn: studio.deliverableMeta[step.id]?.quantity ?? '',
          qtyZh: '',
          qtyEn: '',
          thumb: boardCards[idx]?.poster ?? campaignIdentity.thumb,
          section: (idx === 0 ? 'cover' : idx === deliverables.length - 1 ? 'social' : 'cover') as
            | 'cover'
            | 'social'
            | 'store-shots'
            | 'promo-video'
            | 'in-game-offers',
          stepId: step.id,
        }));

    return baseSlots.map((slot, idx) => {
      const included = !isGameMode || selectedGameSlots.includes(slot.id as GameDeliverySlotId);
      const realState = slot.stepId ? deliverableState(run?.steps[slot.stepId]) : 'waiting';
      let status: 'sample' | 'waiting' | 'making' | 'ready' | 'failed' | 'unselected' = included ? 'sample' : 'unselected';
      if (!included) {
        status = 'unselected';
      } else if (realState === 'ready' || realState === 'making' || realState === 'failed') {
        status = realState;
      } else if (demoRunStep !== null) {
        const activeOrder = baseSlots
          .filter(item => !isGameMode || selectedGameSlots.includes(item.id as GameDeliverySlotId))
          .findIndex(item => item.id === slot.id);
        status = activeOrder < demoRunStep ? 'ready' : activeOrder === demoRunStep ? 'making' : 'waiting';
      }
      return { ...slot, included, status };
    });
  }, [activeVisualStyle, boardCards, campaignIdentity.thumb, deliverables, demoRunStep, isGameMode, primaryGameVisual, run?.steps, selectedGameSlots, studio.deliverableMeta, t]);

  const activeDeliverySlots = deliverySlots.filter(s => s.included);
  const readySlotCount = activeDeliverySlots.filter(s => s.status === 'ready').length;
  const isDemoRunning = demoRunStep !== null && demoRunStep < activeDeliverySlots.length;
  const isKitGenerating = agentWorking || isDemoRunning;

  type SectionPhase = 'sample' | 'waiting' | 'making' | 'ready';
  type DeliverySectionKey = 'cover' | 'social' | 'store-shots' | 'promo-video' | 'in-game-offers';
  const resolveSectionPhase = (section: DeliverySectionKey): SectionPhase => {
    const group = deliverySlots.filter(s => s.section === section && s.included);
    if (group.length === 0) return 'sample';
    if (group.some(s => s.status === 'making')) return 'making';
    if (group.every(s => s.status === 'ready')) return 'ready';
    if (group.some(s => s.status === 'waiting' || s.status === 'ready')) return 'waiting';
    return 'sample';
  };
  const coverSectionPhase = resolveSectionPhase('cover');
  const socialSectionPhase = resolveSectionPhase('social');
  const shotsSectionPhase = resolveSectionPhase('store-shots');
  const videoSectionPhase = resolveSectionPhase('promo-video');
  const offersSectionPhase = resolveSectionPhase('in-game-offers');
  const storeSectionPhase = coverSectionPhase;
  const allSelectedReady = activeDeliverySlots.length > 0 && readySlotCount === activeDeliverySlots.length;

  const phaseLabel = (phase: SectionPhase) =>
    phase === 'ready'
      ? isZh ? '已生成' : 'Generated'
      : phase === 'making'
        ? isZh ? '生成中…' : 'Generating…'
        : phase === 'waiting'
          ? isZh ? '排队中' : 'Queued'
          : isGameMode
            ? isZh ? '待生成' : 'Blueprint'
            : isZh ? '效果示例' : 'Sample';

  const cardBadgeLabel = (phase: SectionPhase) => {
    if (isGameMode) return null;
    return phase === 'making'
      ? isZh ? '制作中…' : 'Making…'
      : phase === 'waiting'
        ? isZh ? '排队中' : 'Queued'
        : phase === 'sample'
          ? isZh ? '示例' : 'Sample'
          : null;
  };

  const toggleGameDeliverySlot = (slotId: GameDeliverySlotId) => {
    reportAdsClick('ads_workbench', 'toggle_options', { sceneId: scenario.id, filterValue: slotId });
    setSelectedGameSlots(prev => {
      if (prev.includes(slotId)) {
        if (prev.length <= 1) {
          showSingleToast(isZh ? '至少保留 1 类宣发产物' : 'Keep at least one deliverable', 'error');
          return prev;
        }
        if (activeCategoryFilter === slotId) {
          setActiveCategoryFilter('all');
        }
        if (slotId === 'in-game-offers') {
          setSelectedExportChannels(ch => ch.filter(id => id !== 'in-game'));
        }
        return prev.filter(id => id !== slotId);
      }
      if (slotId === 'in-game-offers') {
        setSelectedExportChannels(ch => (ch.includes('in-game') ? ch : [...ch, 'in-game']));
      }
      return [...prev, slotId];
    });
  };

  const isGameCategoryVisible = (id: GameDeliverySlotId) =>
    selectedGameSlots.includes(id) && (activeCategoryFilter === 'all' || activeCategoryFilter === id);

  const startLiveDemoProgress = useCallback(() => {
    reportAdsClick('ads_workbench', 'preview_template', { sceneId: scenario.id, filterValue: 'simulate-run' });
    for (const id of demoTimersRef.current) window.clearTimeout(id);
    demoTimersRef.current = [];
    const targetCount = Math.max(1, activeDeliverySlots.length);
    setDemoRunStep(0);
    for (let step = 1; step <= targetCount; step += 1) {
      const timerId = window.setTimeout(() => {
        setDemoRunStep(step);
      }, step * 720);
      demoTimersRef.current.push(timerId);
    }
  }, [activeDeliverySlots.length]);

  const handleAgentSubmit = async (customText?: string) => {
    const trimmed = (customText ?? agentChatInput).trim();
    if (trimmed) {
      setAgentChatInput('');
      update({ idea: trimmed });
    }
    await makeKit(trimmed || undefined);
  };

  const realImageUrls = useMemo(
    () =>
      poolItems
        .filter(
          (item): item is PoolItem & { ref: Extract<PoolRef, { type: 'asset' }> } =>
            item.kind === 'image' && item.ref.type === 'asset' && item.source !== 'upload',
        )
        .map(item => assetMediaUrl(item.ref.assetId, item.ref.versionId)),
    [poolItems],
  );

  const realVideoUrls = useMemo(
    () =>
      poolItems
        .filter(
          (item): item is PoolItem & { ref: Extract<PoolRef, { type: 'asset' }> } =>
            item.kind === 'video' && item.ref.type === 'asset',
        )
        .map(item => assetMediaUrl(item.ref.assetId, item.ref.versionId)),
    [poolItems],
  );

  const gameCoverAssets = useMemo(
    () => [
      {
        id: 'cover-banner',
        labelZh: 'Google Play 置顶横图',
        labelEn: 'Google Play Feature Graphic',
        spec: '1024×500',
        ratioKey: '2-1' as const,
        blueprint: 'gp-banner' as BlueprintVariant,
        cropVariant: 'banner' as const,
        noteZh: 'Google Play 必填置顶宣传横图与预告片封面（无透明通道）',
        noteEn: 'Required Google Play feature graphic & trailer cover',
        shortZh: 'Google Play 置顶',
        shortEn: 'Google Play',
        img: realImageUrls[0] ?? primaryGameVisual,
      },
      {
        id: 'cover-hero',
        labelZh: 'Steam / TapTap 宣传头图',
        labelEn: 'Steam / TapTap 16:9 Hero',
        spec: '16:9 · 1920×1080',
        ratioKey: '16-9' as const,
        blueprint: 'hero-16-9' as BlueprintVariant,
        cropVariant: 'hero' as const,
        noteZh: 'TapTap 详情页顶部主视觉、Steam 展示与官网首屏（附 920×430 胶囊裁切）',
        noteEn: 'TapTap detail hero, Steam 920×430 header & landing art',
        shortZh: 'Steam · TapTap',
        shortEn: 'Steam · TapTap',
        img: realImageUrls[1] ?? realImageUrls[0] ?? activeVisualStyle.trailer,
      },
      {
        id: 'cover-icon',
        labelZh: '商店方形图标',
        labelEn: 'Store App Icon',
        spec: '1:1 · 1024×1024',
        ratioKey: '1-1' as const,
        blueprint: 'icon-squircle' as BlueprintVariant,
        cropVariant: 'icon' as const,
        noteZh: 'App Store 1024² / TapTap & Google Play 512²（直角原图，端内自动裁圆角）',
        noteEn: 'App Store 1024² & TapTap / Google Play 512² square icon',
        shortZh: 'App Store · 商店图标',
        shortEn: 'App Store · GP Icon',
        img: realImageUrls[2] ?? realImageUrls[0] ?? primaryGameVisual,
      },
      {
        id: 'cover-vertical',
        labelZh: '商店竖版封面',
        labelEn: 'Store Vertical Cover',
        spec: '2:3 · 600×900',
        ratioKey: '2-3' as const,
        blueprint: 'vertical-cover' as BlueprintVariant,
        cropVariant: 'vertical' as const,
        noteZh: 'Steam 游戏库 600×900 竖版封皮与 TapTap 竖版卡位',
        noteEn: 'Steam Library 600×900 & TapTap 2:3 vertical cover',
        shortZh: 'Steam 游戏库 · TapTap',
        shortEn: 'Steam Library · TapTap',
        img: realImageUrls[3] ?? realImageUrls[0] ?? activeVisualStyle.socialXhs,
      },
    ],
    [activeVisualStyle, primaryGameVisual, realImageUrls],
  );

  const gameScreenshotAssets = useMemo(
    () => [
      {
        id: 'shot-combat',
        labelZh: '核心玩法实机截图',
        labelEn: 'Core Gameplay Shot',
        spec: '16:9 · 1920×1080',
        blueprint: 'shot-combat' as BlueprintVariant,
        cropVariant: 'shot-1' as const,
        calloutZh: '核心实机玩法',
        calloutEn: 'Core Gameplay',
        shortZh: '核心战斗与实机操作',
        shortEn: 'Core combat & gameplay',
        noteZh: '突出主角操作与核心战斗机制，适合商店首张截图',
        noteEn: 'Highlights core combat & mechanics for slot 1',
        img: realImageUrls[4] ?? realImageUrls[1] ?? realImageUrls[0] ?? activeVisualStyle.combat,
      },
      {
        id: 'shot-world',
        labelZh: '世界观与场景展示',
        labelEn: 'World & Atmosphere',
        spec: '16:9 · 1920×1080',
        blueprint: 'shot-world' as BlueprintVariant,
        cropVariant: 'shot-2' as const,
        calloutZh: '沉浸世界观场景',
        calloutEn: 'World & Scale',
        shortZh: '世界观与大场景氛围',
        shortEn: 'Art direction & world scale',
        noteZh: '展现美术风格与大场景层次，建立第一眼质感',
        noteEn: 'Showcases art direction and world scale',
        img: realImageUrls[5] ?? realImageUrls[2] ?? realImageUrls[0] ?? activeVisualStyle.world,
      },
      {
        id: 'shot-feature',
        labelZh: '特色卖点与高燃瞬间',
        labelEn: 'Feature Highlight Shot',
        spec: '16:9 · 1920×1080',
        blueprint: 'shot-feature' as BlueprintVariant,
        cropVariant: 'shot-3' as const,
        calloutZh: '高燃实机瞬间',
        calloutEn: 'Signature Moment',
        shortZh: '商店展示与卖点标语',
        shortEn: 'Store gallery callout shot',
        noteZh: '适合叠加简短卖点标语，补齐 Steam / TapTap 展示套图',
        noteEn: 'Ready for callout captions across store galleries',
        img: realImageUrls[6] ?? realImageUrls[0] ?? primaryGameVisual,
      },
    ],
    [activeVisualStyle, primaryGameVisual, realImageUrls],
  );

  const gameVideoAssets = useMemo(
    () => [
      {
        id: 'trailer-preview',
        labelZh: '30s 横屏实机预告片',
        labelEn: '30s Gameplay Trailer',
        spec: '16:9 · 1920×1080 · 00:30',
        ratioKey: '16-9' as const,
        shortZh: 'Steam · TapTap · YouTube / B站',
        shortEn: 'Steam · TapTap · YouTube',
        noteZh: '3 秒高能钩子 + 核心实机剪辑 + 愿望单/试玩尾帧，适配 Steam / TapTap / YouTube / B站',
        noteEn: '3s hook, gameplay beats & demo CTA for Steam / TapTap / YouTube',
        img: realImageUrls[1] ?? realImageUrls[0] ?? activeVisualStyle.trailer,
        videoUrl: realVideoUrls[0],
        safeZoneKind: 'hero-16-9' as const,
      },
      {
        id: 'ua-reel-15s',
        labelZh: '15s 竖屏买量短片',
        labelEn: '15s Vertical UA Ad',
        spec: '9:16 · 1080×1920 · 00:15',
        ratioKey: '9-16' as const,
        shortZh: '抖音 · TikTok · Shorts',
        shortEn: 'TikTok · Reels · Shorts',
        noteZh: '节奏紧凑的前 3 秒强冲突开场，避开抖音 / TikTok 右侧与底部遮挡区',
        noteEn: 'High-retention vertical cut keeping clear of TikTok / Reels UI safe zones',
        img: realImageUrls[3] ?? realImageUrls[0] ?? activeVisualStyle.socialTiktok,
        videoUrl: realVideoUrls[1] ?? realVideoUrls[0],
        safeZoneKind: 'tiktok-9-16' as const,
      },
    ],
    [activeVisualStyle, realImageUrls, realVideoUrls],
  );

  const gameOfferAssets = useMemo(
    () => [
      {
        id: 'offer-starter',
        labelZh: '首充特惠礼包',
        labelEn: 'Starter Value Pack',
        spec: '3:4 · 促销图',
        ratioKey: '3-4' as const,
        noteZh: '首购特惠与新手限时礼包主视觉，主体居中构图干净',
        noteEn: 'Starter offer & first-top-up promotional artwork',
        img: realImageUrls[7] ?? realImageUrls[0] ?? activeVisualStyle.bundle,
      },
      {
        id: 'offer-pass',
        labelZh: '赛季战令与限定外观',
        labelEn: 'Season Pass & Skins',
        spec: '3:4 · 活动图',
        ratioKey: '3-4' as const,
        noteZh: '版本更新、月卡与限定皮肤推荐视觉',
        noteEn: 'Battle pass, monthly card & featured skin art',
        img: realImageUrls[8] ?? realImageUrls[1] ?? activeVisualStyle.combat,
      },
      {
        id: 'offer-banner',
        labelZh: '限时活动横幅',
        labelEn: 'Limited Event Banner',
        spec: '16:9 · 推荐位',
        ratioKey: '16-9' as const,
        noteZh: '游戏内活动公告与精选轮播位横版主图',
        noteEn: 'In-game event announcement & featured carousel banner',
        img: realImageUrls[9] ?? realImageUrls[2] ?? activeVisualStyle.world,
      },
    ],
    [activeVisualStyle, realImageUrls],
  );

  const storeGalleryFrames = useMemo(
    () => [
      {
        id: 'hero-cover',
        labelZh: '商店主封面',
        labelEn: 'Store Cover',
        spec: '1024×500',
        noteZh: 'Steam / TapTap 商店主头图与推荐位封面',
        noteEn: 'Steam / TapTap header & featured cover',
        img: realImageUrls[0] ?? primaryGameVisual,
        isVideo: false,
      },
      {
        id: 'trailer-preview',
        labelZh: '30s 实机预告片',
        labelEn: '30s Gameplay Trailer',
        spec: '16:9 · 00:30',
        noteZh: '3 秒高能钩子 + 实机剪辑 + 试玩尾帧',
        noteEn: '3s hook, gameplay beats & demo CTA',
        img: realImageUrls[1] ?? realImageUrls[0] ?? activeVisualStyle.trailer,
        isVideo: true,
      },
      {
        id: 'combat-shot',
        labelZh: '核心玩法实机截图',
        labelEn: 'Core Gameplay Shot',
        spec: '16:9',
        noteZh: '突出核心操作与战斗表现，适合详情页首屏截图',
        noteEn: 'Highlights core combat & mechanics for store gallery',
        img: realImageUrls[4] ?? realImageUrls[1] ?? activeVisualStyle.combat,
        isVideo: false,
      },
      {
        id: 'world-shot',
        labelZh: '世界观与场景截图',
        labelEn: 'World & Atmosphere Shot',
        spec: '16:9',
        noteZh: '展示美术风格与场景层次，补齐商店展示套图',
        noteEn: 'Showcases art direction & world scale for store gallery',
        img: realImageUrls[5] ?? realImageUrls[2] ?? activeVisualStyle.world,
        isVideo: false,
      },
    ],
    [activeVisualStyle, primaryGameVisual, realImageUrls],
  );

  const socialPlatformCards = useMemo(() => {
    const styleDesc = isZh ? activeVisualStyle.zhMood : activeVisualStyle.enMood;
    return [
      {
        id: 'social-x',
        platform: 'x' as const,
        platformLabel: 'X (Twitter)',
        handle: `@${activeGameSlug}`,
        ratio: '16:9 · 1600×900',
        ratioKey: '16-9' as const,
        aspectClass: 'om-ads-plat-media--16-9',
        img: realImageUrls[1] ?? realImageUrls[0] ?? activeVisualStyle.socialX,
        videoUrl: undefined as string | undefined,
        safeZoneKind: 'x-16-9' as const,
        slideBadge: null,
        isVideo: false,
        title: `${activeGameTitle} — Steam Demo Live`,
        body: isZh
          ? `${activeGameTitle} 免费试玩版现已上线！${styleDesc}，欢迎加入 Steam / TapTap 愿望单。`
          : `${activeGameTitle} playable demo is live now (${styleDesc}) — wishlist on Steam today.`,
        tags: '#IndieGame #SteamNextFest #GameDev',
      },
      {
        id: 'social-xhs',
        platform: 'xiaohongshu' as const,
        platformLabel: isZh ? '小红书' : 'Xiaohongshu',
        handle: `${activeGameTitle} 官方`,
        ratio: '3:4 · 1242×1660',
        ratioKey: '3-4' as const,
        aspectClass: 'om-ads-plat-media--3-4',
        img: realImageUrls[2] ?? realImageUrls[0] ?? activeVisualStyle.socialXhs,
        videoUrl: undefined as string | undefined,
        safeZoneKind: 'xhs-3-4' as const,
        slideBadge: '1/3',
        isVideo: false,
        title: isZh ? `熬夜做完的${activeOpenGame.genreZh}终于放试玩了！` : `${activeGameTitle} visual showcase`,
        body: isZh
          ? `整体按「${activeVisualStyle.zhLabel}」视觉统一打磨了三个月，实机截帧与主视觉同步上线，评论区蹲第一批内测玩家！`
          : `Crafted in our ${activeVisualStyle.enLabel} direction. Drop a comment for playtest keys!`,
        tags: isZh ? '#独立游戏 #新游推荐 #Steam游戏' : '#IndieDev #GameArt',
      },
      {
        id: 'social-tiktok',
        platform: 'tiktok' as const,
        platformLabel: isZh ? '抖音 / TikTok' : 'TikTok',
        handle: activeGameTitle,
        ratio: '9:16 · 1080×1920',
        ratioKey: '9-16' as const,
        aspectClass: 'om-ads-plat-media--9-16',
        img: realImageUrls[3] ?? realImageUrls[0] ?? activeVisualStyle.socialTiktok,
        videoUrl: realVideoUrls[1] ?? realVideoUrls[0],
        safeZoneKind: 'tiktok-9-16' as const,
        slideBadge: '0:15',
        isVideo: true,
        title: isZh ? '3 秒高能实机开场 · 竖屏买量短片' : '3s hook vertical trailer',
        body: isZh
          ? `前 3 秒直接切入${activeVisualStyle.zhLabel}高燃画面，末尾接「点击免费试玩」可玩尾帧，专攻信息流点击转化。`
          : `Opens on peak ${activeVisualStyle.enLabel} combat in 3s with a playable trial CTA end-card.`,
        tags: isZh ? '#游戏安利 #实机演示 #买量素材' : '#Gameplay #MobileGame #Trailer',
      },
    ];
  }, [activeGameSlug, activeGameTitle, activeOpenGame.genreEn, activeOpenGame.genreZh, activeVisualStyle, isZh, realImageUrls, realVideoUrls]);

  const selectLightboxMode = (mode: 'steam' | 'taptap' | 'safezone' | 'raw' | 'social') => {
    setPreviewLightboxMode(mode);
    reportAdsClick('ads_workbench', 'mode_switch', { sceneId: scenario.id, filterValue: mode });
  };

  const openExportDialog = () => {
    setExportDialogOpen(true);
    reportAdsClick('ads_workbench', 'export', { sceneId: scenario.id });
    reportAdsWorkbenchSurfaceShown('modal', 'channel-export', scenario.id);
  };

  const selectCategoryTab = (next: 'all' | GameDeliverySlotId) => {
    setActiveCategoryFilter(next);
    reportAdsClick('ads_workbench', 'category_select', { sceneId: scenario.id, filterValue: next });
  };

  const openDeliveryPreview = (item: DeliveryLightboxItem) => {
    let nextMode: 'steam' | 'taptap' | 'safezone' | 'raw' | 'social' = 'raw';
    if (item.kind === 'store') {
      if (item.id === 'cover-banner' || item.id === 'cover-icon' || item.id === 'cover-vertical' || item.id === 'ua-reel-15s') {
        nextMode = 'safezone';
      } else {
        nextMode = 'steam';
      }
      const idx = storeGalleryFrames.findIndex(f => f.id === item.id);
      setLightboxStoreIdx(idx >= 0 ? idx : 0);
    } else if (item.kind === 'social') {
      nextMode = 'social';
    }
    setPreviewLightboxMode(nextMode);
    setPreviewDeliveryItem(item);
    reportAdsClick('ads_workbench', 'expand_preview', { sceneId: scenario.id, filterValue: item.id });
    reportAdsWorkbenchSurfaceShown('detail', nextMode, scenario.id);
  };

  const exportChannelSpecs = useMemo(
    () => [
      {
        id: 'steam',
        folder: 'steam',
        titleZh: 'Steam',
        titleEn: 'Steam',
        filesZh: '920×430 头图 · 600×900 竖图 · 1080p 截图与预告',
        filesEn: '920×430 header · 600×900 capsule · 1080p shots & trailer',
        count: 8,
      },
      {
        id: 'taptap',
        folder: 'taptap',
        titleZh: 'TapTap',
        titleEn: 'TapTap',
        filesZh: '1920×1080 头图 · 512×512 图标 · 3× 实机截图',
        filesEn: '1920×1080 hero · 512×512 icon · 3× screenshots',
        count: 7,
      },
      {
        id: 'app-store',
        folder: 'mobile-stores',
        titleZh: 'App Store & Google Play',
        titleEn: 'App Store & Google Play',
        filesZh: '1024² / 512² 图标 · 1024×500 横图 · 手机截图',
        filesEn: '1024² / 512² icons · 1024×500 banner · phone shots',
        count: 6,
      },
      {
        id: 'social',
        folder: 'social',
        titleZh: '社媒宣发（X · 小红书 · 抖音）',
        titleEn: 'Social (X · XHS · TikTok)',
        filesZh: '16:9 / 3:4 / 9:16 配图、短片与文案',
        filesEn: '16:9 / 3:4 / 9:16 visuals, shorts & copy',
        count: 4,
      },
      {
        id: 'in-game',
        folder: 'in-game',
        titleZh: '游戏内优惠',
        titleEn: 'In-Game Offers',
        filesZh: '首充礼包 · 赛季战令 · 限时活动横幅',
        filesEn: 'Starter pack · Season pass · Event banner',
        count: 3,
      },
    ],
    [],
  );

  const toggleExportChannel = (id: string) => {
    setSelectedExportChannels(prev => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter(item => item !== id);
      }
      return [...prev, id];
    });
  };

  const selectedExportFileCount = exportChannelSpecs
    .filter(ch => selectedExportChannels.includes(ch.id))
    .reduce((sum, ch) => sum + ch.count, 0);

  const handleConfirmChannelExport = async () => {
    setExportDialogOpen(false);
    reportAdsClick('ads_workbench', 'download_package', {
      sceneId: scenario.id,
      filterValue: hasRealOutputs ? 'bundle' : 'manifest',
      position: selectedExportChannels.length,
    });
    if (hasRealOutputs) {
      await onExportBundle();
      return;
    }
    // Download a structured channel spec manifest immediately in demo mode so the export flow is tangible
    const picked = exportChannelSpecs.filter(ch => selectedExportChannels.includes(ch.id));
    const manifest = [
      `# ${activeGameTitle} — 渠道上架素材清单`,
      '',
      ...picked.map(ch => `## ${ch.titleZh} (${ch.folder})\n- ${ch.filesZh}`),
      '',
      `## 社媒宣发文案`,
      ...socialPlatformCards.map(p => `[${p.platformLabel}] ${p.title}\n${p.body}\n${p.tags}\n`),
    ].join('\n');
    try {
      const blob = new Blob([manifest], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeGameSlug}-launch-channels-manifest.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      // ignore in non-browser tests
    }
    showSingleToast(
      isZh
        ? `已按 ${picked.length} 个渠道规范整理 ${selectedExportFileCount} 个上架素材清单并开始下载`
        : `Exported ${selectedExportFileCount} assets across ${picked.length} store channels`,
      'info',
    );
  };

  const refineItemWithAgent = (item: DeliveryLightboxItem) => {
    setPreviewDeliveryItem(null);
    reportAdsClick('ads_workbench', 'ask_agent_element', { sceneId: scenario.id, filterValue: item.id });
    const prefix = isZh ? `微调「${item.title}」：` : `Refine "${item.title}": `;
    setAgentChatInput(prefix);
    window.requestAnimationFrame(() => {
      agentTextareaRef.current?.focus();
    });
  };

  const openRealOutputItem = (item: PoolItem) => {
    setPreviewPoolItem(null);
    reportAdsClick('ads_workbench', 'open_editor', { sceneId: scenario.id });
    if (item.ref.type === 'design') onOpenDesignProject(item.ref.projectId);
    else if (item.ref.type === 'motion') void onOpenMotionProject(item.ref.projectId);
    else if (item.ref.type === 'asset') {
      window.open(`/assets/${encodeURIComponent(item.ref.assetId)}?version=${encodeURIComponent(item.ref.versionId)}`, '_blank', 'noopener,noreferrer');
    }
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    setUploading(true);
    try {
      await api.ensureRun();
      const items: { ref: PoolRef; label: string; stepId: null; source: 'upload' }[] = [];
      for (const file of files) {
        try {
          const asset = await uploadLibraryAsset(file);
          items.push({ ref: { type: 'asset', assetId: asset.id, versionId: asset.currentVersionId }, label: asset.name || file.name, stepId: null, source: 'upload' });
        } catch {
          toast.showToast(t('Could not upload {name}', { name: file.name }), 'error', 'feedback');
        }
      }
      reportAdsReferenceUpload(files.length, items.length);
      if (items.length) await onAddPoolItems(items);
    } finally {
      setUploading(false);
    }
  };

  const activeSpecSummary = isGameMode
    ? outputSizePack === 'multi-store'
      ? isZh ? '全套 5 规格' : 'All 5 specs'
      : (() => {
          const s = GAME_SIZE_SPECS.find(x => x.id === selectedGameSpecId) ?? GAME_SIZE_SPECS[0];
          return `${isZh ? s.zhTitle : s.enTitle} · ${s.ratio}`;
        })()
    : outputSizePack === 'multi-channel'
      ? isZh ? '全渠道 3 尺寸' : 'All 3 ratios'
      : (() => {
          const s = COMMERCE_SIZE_SPECS.find(x => x.id === selectedCommerceSpecId) ?? COMMERCE_SIZE_SPECS[0];
          return `${isZh ? s.zhTitle : s.enTitle} · ${s.ratio}`;
        })();

  return (
    <div
      className="om-ads-shell om-ads-shell--clean"
      data-studio-view={scenario.id}
      data-stage="board"
      style={{ '--om-ads-brand': brandAccent } as CSSProperties}
    >
      {/* Unified 2-Column Super Agent Delivery View: Left Visual Delivery Stage | Right Super Agent Rail */}
      <div className="om-ads-workspace">
        {/* LEFT / CENTER STAGE: Progress Strip + Real Platform Delivery Preview */}
        <section className="om-ads-canvas" aria-label={isZh ? '宣发交付预览画板' : 'Delivery Board'}>
          {/* Single Minimal Control Bar */}
          <div className="om-ads-delivery-bar">
            <span className="om-ads-delivery-bar-title">
              <RemixIcon name="layout-2-line" size={14} />
              <span>{isGameMode ? (isZh ? '游戏宣发产物' : 'Game Marketing Deliverables') : (isZh ? '宣发产物预览' : 'Deliverables Preview')}</span>
            </span>

            <div className="om-ads-delivery-bar-right">
              {import.meta.env.DEV && !onRunInSuperAgent && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-ads-sim-trigger"
                  disabled={isKitGenerating}
                  onClick={() => startLiveDemoProgress()}
                >
                  <RemixIcon name={isKitGenerating ? 'loader-4-line' : 'sparkling-line'} size={13} className={isKitGenerating ? 'om-studio-handoff-spin' : undefined} />
                  <span>
                    {isKitGenerating
                      ? isZh ? `生成中 ${readySlotCount}/${activeDeliverySlots.length}` : `Making ${readySlotCount}/${activeDeliverySlots.length}`
                      : isZh ? '预览生成过程' : 'Simulate Run'}
                  </span>
                </Button>
              )}
              <Button
                variant="plain"
                type="button"
                className="om-ads-export-trigger"
                disabled={exportingBundle}
                onClick={designEntry ? () => void onExportBundle() : openExportDialog}
              >
                <RemixIcon name={exportingBundle ? 'loader-4-line' : 'download-2-line'} size={13} className={exportingBundle ? 'om-studio-handoff-spin' : undefined} />
                <span>{isZh && !designEntry ? '按渠道导出' : t('Export all')}</span>
              </Button>
            </div>
          </div>

          {/* Lightweight Single-Row Category Tab Bar + Live Status (Replaces Redundant 5-Card Strip) */}
          {isGameMode ? (
            <div className="om-ads-cat-bar" aria-label={isZh ? '宣发产物分类切换' : 'Deliverable categories'}>
              <div className="om-ads-cat-tabs" role="tablist" aria-label={isZh ? '产物分类' : 'Categories'}>
                <Button
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={activeCategoryFilter === 'all'}
                  className="om-ads-cat-tab"
                  onClick={() => selectCategoryTab('all')}
                >
                  <span>{isZh ? '全部' : 'All'}</span>
                  <span className="om-ads-cat-tab-count">{activeDeliverySlots.length}</span>
                </Button>
                {activeDeliverySlots.map(slot => (
                  <Button
                    key={slot.id}
                    variant="plain"
                    type="button"
                    role="tab"
                    aria-selected={activeCategoryFilter === slot.id}
                    className="om-ads-cat-tab"
                    data-status={slot.status}
                    onClick={() => selectCategoryTab(slot.id as GameDeliverySlotId)}
                  >
                    {slot.status === 'making' && (
                      <RemixIcon name="loader-4-line" size={12} className="om-studio-handoff-spin" />
                    )}
                    {slot.status === 'ready' && (
                      <RemixIcon name="check-line" size={12} className="om-ads-cat-tab-check" />
                    )}
                    <span>{isZh ? slot.zh : slot.en}</span>
                  </Button>
                ))}
              </div>

              <div className="om-ads-cat-status">
                {isKitGenerating ? (
                  <span className="om-ads-progress-live-hint">
                    <i className="om-ads-progress-pulse" aria-hidden="true" />
                    {isZh ? `并行生成中 ${readySlotCount}/${activeDeliverySlots.length}` : `Generating ${readySlotCount}/${activeDeliverySlots.length}`}
                  </span>
                ) : allSelectedReady ? (
                  <span className="om-ads-progress-live-hint">
                    <RemixIcon name="checkbox-circle-line" size={13} />
                    {isZh ? `已生成全部 ${readySlotCount} 类` : `All ${readySlotCount} ready`}
                  </span>
                ) : (
                  <span className="om-ads-progress-sample-hint">
                    {isZh ? `共 ${activeDeliverySlots.length} 类规格` : `${activeDeliverySlots.length} deliverable sets`}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="om-ads-progress-strip" aria-label={isZh ? '整套产物生成进度' : 'Deliverable progress'}>
              <div className="om-ads-progress-head">
                <div className="om-ads-progress-title">
                  <strong>{isZh ? '你的整套宣发产物' : 'Your Campaign Kit'}</strong>
                  <span className="om-ads-progress-counter">
                    {isZh ? `已选 ${activeDeliverySlots.length}/${deliverySlots.length} · 已完成 ${readySlotCount}` : `${activeDeliverySlots.length}/${deliverySlots.length} selected · ${readySlotCount} ready`}
                  </span>
                </div>
                {isKitGenerating ? (
                  <span className="om-ads-progress-live-hint">
                    <i className="om-ads-progress-pulse" aria-hidden="true" />
                    {isZh ? 'Super Agent 正在后台并行制作，做好一样立刻替换示例' : 'Super Agent generating in parallel…'}
                  </span>
                ) : allSelectedReady ? (
                  <span className="om-ads-progress-live-hint">
                    <RemixIcon name="checkbox-circle-line" size={13} />
                    {isZh ? `已完成全部 ${readySlotCount} 类实产 · 可直接预览或右上角导出` : `All ${readySlotCount} assets generated`}
                  </span>
                ) : (
                  <span className="om-ads-progress-sample-hint">
                    {isZh ? '效果示例 · 点击右侧「生成」后将替换为你的实产' : 'Sample preview · Click Generate to create assets'}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Single Source Reference Strip (Game Mode): keeps template/game reference distinct from generated slots */}
          {isGameMode && (
            <div className="om-ads-ref-strip" data-ready={allSelectedReady ? 'true' : 'false'}>
              <div className="om-ads-ref-strip-left">
                <img
                  src={primaryGameVisual}
                  alt={activeGameTitle}
                  className="om-ads-ref-strip-thumb"
                />
                <div className="om-ads-ref-strip-copy">
                  <div className="om-ads-ref-strip-title">
                    <span className="om-ads-ref-strip-kicker">
                      {activeOpenGame.isLiveGame
                        ? isZh ? '已关联游戏' : 'Linked Game'
                        : isZh ? '参考风格' : 'Style Reference'}
                    </span>
                    <strong>{activeGameTitle}</strong>
                  </div>
                  <p>
                    {isKitGenerating
                      ? isZh
                        ? `正在并行生成 ${readySlotCount}/${activeDeliverySlots.length} 类物料…`
                        : `Generating ${readySlotCount}/${activeDeliverySlots.length} sets…`
                      : allSelectedReady
                        ? isZh
                          ? '点击下方任意成品可校验 Steam / TapTap / 社媒实景'
                          : 'Click any deliverable to inspect platform previews'
                        : isZh
                          ? '点击右侧「一键生成整套」即可按此风格生成全部规格'
                          : 'Click Generate on the right to render all selected specs'}
                  </p>
                </div>
              </div>
              {allSelectedReady && !hasRealOutputs && demoRunStep !== null && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-ads-ref-reset-btn"
                  onClick={() => setDemoRunStep(null)}
                >
                  <RemixIcon name="refresh-line" size={12} />
                  <span>{isZh ? '回到待生成蓝图' : 'Reset blueprint'}</span>
                </Button>
              )}
            </div>
          )}

          {/* Real Background Super Agent Progress Bar (when backend Super Agent is running) */}
          {agentWorking && (
            <div className="om-ads-batch-banner" role="status">
              <RemixIcon name="loader-4-line" size={15} className="om-studio-handoff-spin" />
              <div className="om-ads-batch-banner-copy">
                <strong>
                  {isZh ? '后台 Super Agent 正在批量生成整套物料，成品产出后将直接显示在下方…' : 'Background Agent is assembling your kit — outputs appear below as they finish…'}
                </strong>
                <div className="om-ads-progress-track">
                  <div className="om-ads-progress-fill" style={{ width: '45%' }} />
                </div>
              </div>
            </div>
          )}

          {/* Real Generated Outputs Surfaced Directly on the Campaign Board */}
          {hasRealOutputs && (
            <section className="om-ads-real-outputs" aria-label={isZh ? '本次已生成成品' : 'Generated deliverables'}>
              <div className="om-ads-real-outputs-head">
                <strong>{isZh ? `本次已生成成品（${realOutputCount}）` : `Generated deliverables (${realOutputCount})`}</strong>
                <span>{isZh ? '点击卡片可预览详情、进入专业编辑器，或点右上角全部导出' : 'Click any deliverable to preview, open in editor, or Export all'}</span>
              </div>
              <div className="om-ads-real-outputs-grid">
                {realOutputsByStep.map(({ step, items, posts, scripts }) => (
                  <Fragment key={step.id}>
                    {items.map(item => (
                      <article
                        key={item.id}
                        className="om-ads-real-card"
                        role="button"
                        tabIndex={0}
                        onClick={() => setPreviewPoolItem(item)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setPreviewPoolItem(item);
                          }
                        }}
                      >
                        <div className="om-ads-real-card-thumb">
                          <PoolThumb item={item} run={run} size="lg" hoverPreview />
                        </div>
                        <div className="om-ads-real-card-foot">
                          <strong title={item.label}>{item.label}</strong>
                          <span>{t(step.title)}</span>
                        </div>
                      </article>
                    ))}
                    {posts.map((post, postIdx) => {
                      const copyBody = [post.title, post.text, post.hashtags?.join(' ')].filter(Boolean).join('\n\n');
                      return (
                        <article key={`${step.id}:post:${post.platform}:${postIdx}`} className="om-ads-real-copy-card">
                          <div className="om-ads-real-copy-head">
                            <SocialPlatformGlyph platform={post.platform} size="sm" />
                            <strong>{post.title || post.platform}</strong>
                            <Button
                              variant="plain"
                              type="button"
                              className="om-ads-real-copy-btn"
                              onClick={() => void copyText(copyBody, post.platform)}
                            >
                              <RemixIcon name="file-copy-line" size={12} />
                              <span>{isZh ? '复制' : 'Copy'}</span>
                            </Button>
                          </div>
                          <p>{post.text}</p>
                        </article>
                      );
                    })}
                    {scripts.map((scriptText, scriptIdx) => (
                      <article key={`${step.id}:script:${scriptIdx}`} className="om-ads-real-copy-card">
                        <div className="om-ads-real-copy-head">
                          <RemixIcon name="file-text-line" size={14} />
                          <strong>{t(step.title)}</strong>
                          <Button
                            variant="plain"
                            type="button"
                            className="om-ads-real-copy-btn"
                            onClick={() => void copyText(scriptText, t(step.title))}
                          >
                            <RemixIcon name="file-copy-line" size={12} />
                            <span>{isZh ? '复制' : 'Copy'}</span>
                          </Button>
                        </div>
                        <p>{scriptText}</p>
                      </article>
                    ))}
                  </Fragment>
                ))}
              </div>
              {!designEntry && (
                <div className="om-ads-real-outputs-divider">
                  <span>{isZh ? '以下为平台投放实景预览' : 'Platform placement preview below'}</span>
                </div>
              )}
            </section>
          )}

          {/* DELIVERABLE-FIRST SHOWCASE (Game mode: 5 clean deliverable categories; Commerce mode: core visuals + social) */}
          <div className="om-ads-platform-stage">
            {designEntry ? (
              <section className="om-ads-platform-block" aria-label={t('Preview')}>
                <div className="om-ads-store-assets-grid">
                  {boardCards.map(card => (
                    <article key={card.id} className="om-ads-store-asset-card">
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-store-asset-media om-ads-clickable-preview h-auto"
                        aria-label={card.headline}
                        onClick={() => openDeliveryPreview({
                          id: card.id,
                          title: card.headline,
                          subtitle: card.channelLabel,
                          ratio: card.ratio,
                          img: card.poster,
                          phase: 'sample',
                          kind: 'design',
                          copyText: card.kind === 'social' ? card.subcopy : undefined,
                          tags: card.hashtags?.join(' '),
                        })}
                      >
                        <img src={card.poster} alt="" loading="lazy" />
                        <span className="om-ads-sample-corner-tag" data-phase="sample">{cardBadgeLabel('sample')}</span>
                        <span className="om-ads-plat-ratio-tag" lang="en">{card.ratio}</span>
                      </Button>
                      <div className="om-ads-store-asset-foot">
                        <strong>{card.headline}</strong>
                        <small>{card.channelLabel}</small>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ) : isGameMode ? (
              <>
                {/* 1. 封面与图标 */}
                {isGameCategoryVisible('cover') && (
                  <section
                    ref={storePreviewRef}
                    className="om-ads-platform-block"
                    data-phase={coverSectionPhase}
                    aria-label={isZh ? '封面与图标' : 'Covers & Icon'}
                  >
                    <div className="om-ads-platform-block-head">
                      <div className="om-ads-platform-title-wrap">
                        <h3>{isZh ? '封面与图标' : 'Covers & Icon'}</h3>
                        {coverSectionPhase !== 'sample' && (
                          <span className="om-ads-phase-pill" data-phase={coverSectionPhase}>
                            {coverSectionPhase === 'making' && <RemixIcon name="loader-4-line" size={11} className="om-studio-handoff-spin" />}
                            {coverSectionPhase === 'ready' && <RemixIcon name="check-line" size={11} />}
                            {phaseLabel(coverSectionPhase)}
                          </span>
                        )}
                      </div>
                      <span>{isZh ? `${gameCoverAssets.length} 张` : `${gameCoverAssets.length} assets`}</span>
                    </div>

                    <div className="om-ads-deliv-grid om-ads-deliv-grid--4">
                      {gameCoverAssets.map(item => (
                        <article key={item.id} className="om-ads-store-asset-card">
                          <div
                            className="om-ads-deliv-ratio-stage om-ads-clickable-preview"
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              openDeliveryPreview({
                                id: item.id,
                                title: `${isZh ? item.labelZh : item.labelEn} · ${item.spec}`,
                                subtitle: `${activeGameTitle} · ${isZh ? item.noteZh : item.noteEn}`,
                                ratio: item.spec,
                                img: item.img,
                                phase: coverSectionPhase,
                                kind: 'store',
                                safeZoneKind:
                                  item.id === 'cover-banner'
                                    ? 'gp-banner'
                                    : item.id === 'cover-icon'
                                      ? 'icon-squircle'
                                      : item.id === 'cover-vertical'
                                        ? 'vertical-cover'
                                        : 'hero-16-9',
                              })
                            }
                            onKeyDown={event => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                openDeliveryPreview({
                                  id: item.id,
                                  title: `${isZh ? item.labelZh : item.labelEn} · ${item.spec}`,
                                  subtitle: `${activeGameTitle} · ${isZh ? item.noteZh : item.noteEn}`,
                                  ratio: item.spec,
                                  img: item.img,
                                  phase: coverSectionPhase,
                                  kind: 'store',
                                  safeZoneKind:
                                    item.id === 'cover-banner'
                                      ? 'gp-banner'
                                      : item.id === 'cover-icon'
                                        ? 'icon-squircle'
                                        : item.id === 'cover-vertical'
                                          ? 'vertical-cover'
                                          : 'hero-16-9',
                                });
                              }
                            }}
                          >
                            <div
                              className="om-ads-deliv-ratio-frame"
                              data-ratio={item.ratioKey}
                              data-crop={coverSectionPhase === 'ready' ? item.cropVariant : undefined}
                            >
                              {coverSectionPhase === 'ready' ? (
                                <>
                                  <img src={item.img} alt={isZh ? item.labelZh : item.labelEn} loading="lazy" className="om-ads-reveal-media" />
                                  {item.id === 'cover-banner' && (
                                    <span className="om-ads-gen-banner-lockup" aria-hidden="true">
                                      <strong>{activeGameTitle}</strong>
                                    </span>
                                  )}
                                </>
                              ) : (
                                <DeliveryBlueprint variant={item.blueprint} phase={coverSectionPhase} spec={item.spec} isZh={isZh} />
                              )}
                            </div>
                            {coverSectionPhase === 'making' && <span className="om-ads-progress-slot-shimmer" aria-hidden="true" />}
                            {cardBadgeLabel(coverSectionPhase) && (
                              <span className="om-ads-sample-corner-tag" data-phase={coverSectionPhase}>
                                {cardBadgeLabel(coverSectionPhase)}
                              </span>
                            )}
                            <span className="om-ads-preview-zoom-hint" aria-hidden="true">
                              <RemixIcon name="fullscreen-line" size={12} />
                              <span>{isZh ? '预览' : 'Preview'}</span>
                            </span>
                            {coverSectionPhase === 'ready' && (
                              <span className="om-ads-plat-ratio-tag" lang="en">{item.spec}</span>
                            )}
                          </div>
                          <div className="om-ads-store-asset-foot">
                            <div>
                              <strong>{isZh ? item.labelZh : item.labelEn}</strong>
                            </div>
                            <small>{isZh ? item.shortZh : item.shortEn}</small>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {/* 2. 商店截图 */}
                {isGameCategoryVisible('store-shots') && (
                  <section
                    ref={shotsPreviewRef}
                    className="om-ads-platform-block"
                    data-phase={shotsSectionPhase}
                    aria-label={isZh ? '商店截图' : 'Store Screenshots'}
                  >
                    <div className="om-ads-platform-block-head">
                      <div className="om-ads-platform-title-wrap">
                        <h3>{isZh ? '商店截图' : 'Store Screenshots'}</h3>
                        {shotsSectionPhase !== 'sample' && (
                          <span className="om-ads-phase-pill" data-phase={shotsSectionPhase}>
                            {shotsSectionPhase === 'making' && <RemixIcon name="loader-4-line" size={11} className="om-studio-handoff-spin" />}
                            {shotsSectionPhase === 'ready' && <RemixIcon name="check-line" size={11} />}
                            {phaseLabel(shotsSectionPhase)}
                          </span>
                        )}
                      </div>
                      <span>{isZh ? `${gameScreenshotAssets.length} 张` : `${gameScreenshotAssets.length} shots`}</span>
                    </div>

                    <div className="om-ads-deliv-grid om-ads-deliv-grid--3">
                      {gameScreenshotAssets.map(shot => (
                        <article key={shot.id} className="om-ads-store-asset-card">
                          <div
                            className="om-ads-store-asset-media om-ads-clickable-preview"
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              openDeliveryPreview({
                                id: shot.id,
                                title: `${isZh ? shot.labelZh : shot.labelEn} · ${shot.spec}`,
                                subtitle: `${activeGameTitle} · ${isZh ? shot.noteZh : shot.noteEn}`,
                                ratio: shot.spec,
                                img: shot.img,
                                phase: shotsSectionPhase,
                                kind: 'store',
                              })
                            }
                            onKeyDown={event => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                openDeliveryPreview({
                                  id: shot.id,
                                  title: `${isZh ? shot.labelZh : shot.labelEn} · ${shot.spec}`,
                                  subtitle: `${activeGameTitle} · ${isZh ? shot.noteZh : shot.noteEn}`,
                                  ratio: shot.spec,
                                  img: shot.img,
                                  phase: shotsSectionPhase,
                                  kind: 'store',
                                });
                              }
                            }}
                          >
                            {shotsSectionPhase === 'ready' ? (
                              <>
                                <img
                                  src={shot.img}
                                  alt={isZh ? shot.labelZh : shot.labelEn}
                                  loading="lazy"
                                  className="om-ads-reveal-media"
                                  data-crop={shot.cropVariant}
                                />
                                <span className="om-ads-gen-shot-callout" aria-hidden="true">
                                  {isZh ? shot.calloutZh : shot.calloutEn}
                                </span>
                              </>
                            ) : (
                              <DeliveryBlueprint variant={shot.blueprint} phase={shotsSectionPhase} spec={shot.spec} isZh={isZh} />
                            )}
                            {shotsSectionPhase === 'making' && <span className="om-ads-progress-slot-shimmer" aria-hidden="true" />}
                            {cardBadgeLabel(shotsSectionPhase) && (
                              <span className="om-ads-sample-corner-tag" data-phase={shotsSectionPhase}>
                                {cardBadgeLabel(shotsSectionPhase)}
                              </span>
                            )}
                            <span className="om-ads-preview-zoom-hint" aria-hidden="true">
                              <RemixIcon name="fullscreen-line" size={12} />
                              <span>{isZh ? '预览' : 'Preview'}</span>
                            </span>
                            {shotsSectionPhase === 'ready' && (
                              <span className="om-ads-plat-ratio-tag" lang="en">{shot.spec}</span>
                            )}
                          </div>
                          <div className="om-ads-store-asset-foot">
                            <div>
                              <strong>{isZh ? shot.labelZh : shot.labelEn}</strong>
                            </div>
                            <small>{isZh ? shot.shortZh : shot.shortEn}</small>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {/* 3. 宣传视频 */}
                {isGameCategoryVisible('promo-video') && (
                  <section
                    ref={videoPreviewRef}
                    className="om-ads-platform-block"
                    data-phase={videoSectionPhase}
                    aria-label={isZh ? '宣传视频' : 'Promo Videos'}
                  >
                    <div className="om-ads-platform-block-head">
                      <div className="om-ads-platform-title-wrap">
                        <h3>{isZh ? '宣传视频' : 'Promo Videos'}</h3>
                        {videoSectionPhase !== 'sample' && (
                          <span className="om-ads-phase-pill" data-phase={videoSectionPhase}>
                            {videoSectionPhase === 'making' && <RemixIcon name="loader-4-line" size={11} className="om-studio-handoff-spin" />}
                            {videoSectionPhase === 'ready' && <RemixIcon name="check-line" size={11} />}
                            {phaseLabel(videoSectionPhase)}
                          </span>
                        )}
                      </div>
                      <span>{isZh ? `${gameVideoAssets.length} 条` : `${gameVideoAssets.length} clips`}</span>
                    </div>

                    <div className="om-ads-deliv-grid om-ads-deliv-grid--video">
                      {gameVideoAssets.map(video => (
                        <article key={video.id} className="om-ads-store-asset-card">
                          <div
                            className={
                              video.ratioKey === '9-16'
                                ? 'om-ads-deliv-ratio-stage om-ads-deliv-ratio-stage--video om-ads-clickable-preview'
                                : 'om-ads-store-asset-media om-ads-clickable-preview'
                            }
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              openDeliveryPreview({
                                id: video.id,
                                title: `${isZh ? video.labelZh : video.labelEn} · ${video.spec}`,
                                subtitle: `${activeGameTitle} · ${isZh ? video.noteZh : video.noteEn}`,
                                ratio: video.spec,
                                img: video.img,
                                videoUrl: video.videoUrl,
                                phase: videoSectionPhase,
                                kind: 'store',
                                isVideo: true,
                                safeZoneKind: video.safeZoneKind,
                              })
                            }
                            onKeyDown={event => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                openDeliveryPreview({
                                  id: video.id,
                                  title: `${isZh ? video.labelZh : video.labelEn} · ${video.spec}`,
                                  subtitle: `${activeGameTitle} · ${isZh ? video.noteZh : video.noteEn}`,
                                  ratio: video.spec,
                                  img: video.img,
                                  videoUrl: video.videoUrl,
                                  phase: videoSectionPhase,
                                  kind: 'store',
                                  isVideo: true,
                                  safeZoneKind: video.safeZoneKind,
                                });
                              }
                            }}
                          >
                            {video.ratioKey === '9-16' ? (
                              <div className="om-ads-deliv-ratio-frame" data-ratio="9-16">
                                {videoSectionPhase === 'ready' ? (
                                  video.videoUrl ? (
                                    <video src={video.videoUrl} poster={video.img} muted loop playsInline autoPlay className="om-ads-reveal-media" />
                                  ) : (
                                    <img src={video.img} alt={isZh ? video.labelZh : video.labelEn} loading="lazy" className="om-ads-reveal-media" data-crop="vertical" />
                                  )
                                ) : (
                                  <DeliveryBlueprint variant="video-9-16" phase={videoSectionPhase} spec={video.spec} isZh={isZh} />
                                )}
                              </div>
                            ) : videoSectionPhase === 'ready' ? (
                              video.videoUrl ? (
                                <video src={video.videoUrl} poster={video.img} muted loop playsInline autoPlay className="om-ads-reveal-media" />
                              ) : (
                                <img src={video.img} alt={isZh ? video.labelZh : video.labelEn} loading="lazy" className="om-ads-reveal-media" />
                              )
                            ) : (
                              <DeliveryBlueprint variant="video-16-9" phase={videoSectionPhase} spec={video.spec} isZh={isZh} />
                            )}
                            {videoSectionPhase === 'making' && <span className="om-ads-progress-slot-shimmer" aria-hidden="true" />}
                            {cardBadgeLabel(videoSectionPhase) && (
                              <span className="om-ads-sample-corner-tag" data-phase={videoSectionPhase}>
                                {cardBadgeLabel(videoSectionPhase)}
                              </span>
                            )}
                            {videoSectionPhase === 'ready' && (
                              video.videoUrl ? (
                                <span className="om-ads-video-play-badge om-ads-video-play-badge--sm" aria-hidden="true">
                                  <RemixIcon name="play-fill" size={16} />
                                </span>
                              ) : (
                                <span className="om-ads-video-sample-chip" aria-hidden="true">
                                  <RemixIcon name="clapperboard-fill" size={12} />
                                  <span>{isZh ? '生成后可播放' : 'Playable once generated'}</span>
                                </span>
                              )
                            )}
                            <span className="om-ads-preview-zoom-hint" aria-hidden="true">
                              <RemixIcon name="fullscreen-line" size={12} />
                              <span>{isZh ? '预览' : 'Preview'}</span>
                            </span>
                            {videoSectionPhase === 'ready' && (
                              <span className="om-ads-plat-ratio-tag" lang="en">{video.spec}</span>
                            )}
                          </div>
                          <div className="om-ads-store-asset-foot">
                            <div>
                              <strong>{isZh ? video.labelZh : video.labelEn}</strong>
                              {videoSectionPhase === 'ready' && <span lang="en">· {video.spec}</span>}
                            </div>
                            <small>{isZh ? video.shortZh : video.shortEn}</small>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {/* 4. 社媒素材 */}
                {isGameCategoryVisible('social') && (
                  <section
                    ref={socialPreviewRef}
                    className="om-ads-platform-block"
                    data-phase={socialSectionPhase}
                    aria-label={isZh ? '社媒素材' : 'Social Kit'}
                  >
                    <div className="om-ads-platform-block-head">
                      <div className="om-ads-platform-title-wrap">
                        <h3>{isZh ? '社媒素材' : 'Social Kit'}</h3>
                        {socialSectionPhase !== 'sample' && (
                          <span className="om-ads-phase-pill" data-phase={socialSectionPhase}>
                            {socialSectionPhase === 'making' && <RemixIcon name="loader-4-line" size={11} className="om-studio-handoff-spin" />}
                            {socialSectionPhase === 'ready' && <RemixIcon name="check-line" size={11} />}
                            {phaseLabel(socialSectionPhase)}
                          </span>
                        )}
                      </div>
                      <span>{isZh ? `${socialPlatformCards.length} 套` : `${socialPlatformCards.length} posts`}</span>
                    </div>

                    <div className="om-ads-deliv-grid om-ads-deliv-grid--3">
                      {socialPlatformCards.map(post => (
                        <article key={post.id} className="om-ads-store-asset-card">
                          <div
                            className="om-ads-deliv-ratio-stage om-ads-deliv-ratio-stage--tall om-ads-clickable-preview"
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              openDeliveryPreview({
                                id: post.id,
                                title: `${post.platformLabel} · ${post.ratio}`,
                                subtitle: post.title,
                                ratio: post.ratio,
                                img: post.img,
                                videoUrl: post.videoUrl,
                                phase: socialSectionPhase,
                                kind: 'social',
                                platform: post.platform,
                                platformLabel: post.platformLabel,
                                handle: post.handle,
                                copyText: post.body,
                                tags: post.tags,
                                isVideo: post.isVideo,
                                safeZoneKind: post.safeZoneKind,
                              })
                            }
                            onKeyDown={event => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                openDeliveryPreview({
                                  id: post.id,
                                  title: `${post.platformLabel} · ${post.ratio}`,
                                  subtitle: post.title,
                                  ratio: post.ratio,
                                  img: post.img,
                                  videoUrl: post.videoUrl,
                                  phase: socialSectionPhase,
                                  kind: 'social',
                                  platform: post.platform,
                                  platformLabel: post.platformLabel,
                                  handle: post.handle,
                                  copyText: post.body,
                                  tags: post.tags,
                                  isVideo: post.isVideo,
                                  safeZoneKind: post.safeZoneKind,
                                });
                              }
                            }}
                          >
                            <div
                              className="om-ads-deliv-ratio-frame"
                              data-ratio={post.ratioKey}
                            >
                              {socialSectionPhase === 'ready' ? (
                                post.videoUrl ? (
                                  <video src={post.videoUrl} poster={post.img} muted loop playsInline autoPlay className="om-ads-reveal-media" />
                                ) : (
                                  <img
                                    src={post.img}
                                    alt={post.title}
                                    loading="lazy"
                                    className="om-ads-reveal-media"
                                    data-crop={post.platform === 'xiaohongshu' ? 'vertical' : post.platform === 'tiktok' ? 'shot-3' : 'hero'}
                                  />
                                )
                              ) : (
                                <DeliveryBlueprint
                                  variant={
                                    post.platform === 'xiaohongshu'
                                      ? 'social-xhs'
                                      : post.platform === 'tiktok'
                                        ? 'social-tiktok'
                                        : 'social-x'
                                  }
                                  phase={socialSectionPhase}
                                  spec={post.ratio}
                                  isZh={isZh}
                                />
                              )}
                            </div>
                            {socialSectionPhase === 'making' && <span className="om-ads-progress-slot-shimmer" aria-hidden="true" />}
                            {cardBadgeLabel(socialSectionPhase) && (
                              <span className="om-ads-sample-corner-tag" data-phase={socialSectionPhase}>
                                {cardBadgeLabel(socialSectionPhase)}
                              </span>
                            )}
                            <span className="om-ads-preview-zoom-hint" aria-hidden="true">
                              <RemixIcon name="fullscreen-line" size={12} />
                              <span>{isZh ? '预览' : 'Preview'}</span>
                            </span>
                            {socialSectionPhase === 'ready' && (
                              <span className="om-ads-plat-ratio-tag" lang="en">{post.ratio}</span>
                            )}
                          </div>
                          <div className="om-ads-store-asset-foot">
                            <div className="om-ads-deliv-card-head-row">
                              <strong>{post.platformLabel}</strong>
                              <Button
                                variant="plain"
                                type="button"
                                className="om-ads-social-copy-btn"
                                aria-label={isZh ? `复制 ${post.platformLabel} 文案` : `Copy ${post.platformLabel} copy`}
                                onClick={() => {
                                  reportAdsClick('ads_workbench', 'copy', { sceneId: scenario.id, filterValue: post.platform });
                                  void copyText(`${post.title}\n\n${post.body}\n\n${post.tags}`, post.platformLabel);
                                }}
                              >
                                <RemixIcon name="file-copy-line" size={12} />
                              </Button>
                            </div>
                            <small>{post.title}</small>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {/* 5. 游戏内优惠（可选拓展） */}
                {isGameCategoryVisible('in-game-offers') && (
                  <section
                    ref={offersPreviewRef}
                    className="om-ads-platform-block"
                    data-phase={offersSectionPhase}
                    aria-label={isZh ? '游戏内优惠' : 'In-Game Offers'}
                  >
                    <div className="om-ads-platform-block-head">
                      <div className="om-ads-platform-title-wrap">
                        <h3>{isZh ? '游戏内优惠' : 'In-Game Offers'}</h3>
                        {offersSectionPhase !== 'sample' && (
                          <span className="om-ads-phase-pill" data-phase={offersSectionPhase}>
                            {offersSectionPhase === 'making' && <RemixIcon name="loader-4-line" size={11} className="om-studio-handoff-spin" />}
                            {offersSectionPhase === 'ready' && <RemixIcon name="check-line" size={11} />}
                            {phaseLabel(offersSectionPhase)}
                          </span>
                        )}
                      </div>
                      <span>{isZh ? `${gameOfferAssets.length} 张` : `${gameOfferAssets.length} offers`}</span>
                    </div>

                    <div className="om-ads-deliv-grid om-ads-deliv-grid--3">
                      {gameOfferAssets.map(offer => (
                        <article key={offer.id} className="om-ads-store-asset-card">
                          <div
                            className="om-ads-deliv-ratio-stage om-ads-deliv-ratio-stage--tall om-ads-clickable-preview"
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              openDeliveryPreview({
                                id: offer.id,
                                title: `${isZh ? offer.labelZh : offer.labelEn} · ${offer.spec}`,
                                subtitle: `${activeGameTitle} · ${isZh ? offer.noteZh : offer.noteEn}`,
                                ratio: offer.spec,
                                img: offer.img,
                                phase: offersSectionPhase,
                                kind: 'ingame',
                              })
                            }
                            onKeyDown={event => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                openDeliveryPreview({
                                  id: offer.id,
                                  title: `${isZh ? offer.labelZh : offer.labelEn} · ${offer.spec}`,
                                  subtitle: `${activeGameTitle} · ${isZh ? offer.noteZh : offer.noteEn}`,
                                  ratio: offer.spec,
                                  img: offer.img,
                                  phase: offersSectionPhase,
                                  kind: 'ingame',
                                });
                              }
                            }}
                          >
                            <div className="om-ads-deliv-ratio-frame" data-ratio={offer.ratioKey}>
                              {offersSectionPhase === 'ready' ? (
                                <img
                                  src={offer.img}
                                  alt={isZh ? offer.labelZh : offer.labelEn}
                                  loading="lazy"
                                  className="om-ads-reveal-media"
                                  data-crop={offer.ratioKey === '16-9' ? 'banner' : 'vertical'}
                                />
                              ) : (
                                <DeliveryBlueprint
                                  variant={offer.ratioKey === '16-9' ? 'offer-banner' : 'offer-vertical'}
                                  phase={offersSectionPhase}
                                  spec={offer.spec}
                                  isZh={isZh}
                                />
                              )}
                            </div>
                            {offersSectionPhase === 'making' && <span className="om-ads-progress-slot-shimmer" aria-hidden="true" />}
                            {cardBadgeLabel(offersSectionPhase) && (
                              <span className="om-ads-sample-corner-tag" data-phase={offersSectionPhase}>
                                {cardBadgeLabel(offersSectionPhase)}
                              </span>
                            )}
                            <span className="om-ads-preview-zoom-hint" aria-hidden="true">
                              <RemixIcon name="fullscreen-line" size={12} />
                              <span>{isZh ? '预览' : 'Preview'}</span>
                            </span>
                            {offersSectionPhase === 'ready' && (
                              <span className="om-ads-plat-ratio-tag" lang="en">{offer.spec}</span>
                            )}
                          </div>
                          <div className="om-ads-store-asset-foot">
                            <div>
                              <strong>{isZh ? offer.labelZh : offer.labelEn}</strong>
                            </div>
                            <small>{isZh ? offer.noteZh : offer.noteEn}</small>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}
              </>
            ) : (
              <>
                {/* Commerce Mode: Core Visuals + Social Media */}
                <section
                  ref={storePreviewRef}
                  className="om-ads-platform-block"
                  data-phase={storeSectionPhase}
                  aria-label={isZh ? '主视觉与视频素材' : 'Core campaign visuals'}
                >
                  <div className="om-ads-platform-block-head">
                    <div className="om-ads-platform-title-wrap">
                      <h3>{isZh ? '主视觉 · 详情页 · 宣传视频' : 'Hero Visuals · Pages · Promo Video'}</h3>
                      <span className="om-ads-phase-pill" data-phase={storeSectionPhase}>
                        {storeSectionPhase === 'making' && <RemixIcon name="loader-4-line" size={11} className="om-studio-handoff-spin" />}
                        {storeSectionPhase === 'ready' && <RemixIcon name="check-line" size={11} />}
                        {phaseLabel(storeSectionPhase)}
                      </span>
                    </div>
                    <span>{isZh ? '点击卡片放大预览或单张微调' : 'Click any card to preview or refine'}</span>
                  </div>

                  <div className="om-ads-store-assets-grid">
                    {storeGalleryFrames.map(frame => (
                      <article key={frame.id} className="om-ads-store-asset-card">
                        <div
                          className="om-ads-store-asset-media om-ads-clickable-preview"
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            openDeliveryPreview({
                              id: frame.id,
                              title: `${isZh ? frame.labelZh : frame.labelEn} · ${frame.spec}`,
                              subtitle: `${activeGameTitle} · ${isZh ? frame.noteZh : frame.noteEn}`,
                              ratio: frame.spec,
                              img: frame.img,
                              phase: storeSectionPhase,
                              kind: 'store',
                              isVideo: frame.isVideo,
                            })
                          }
                          onKeyDown={event => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              openDeliveryPreview({
                                id: frame.id,
                                title: `${isZh ? frame.labelZh : frame.labelEn} · ${frame.spec}`,
                                subtitle: `${activeGameTitle} · ${isZh ? frame.noteZh : frame.noteEn}`,
                                ratio: frame.spec,
                                img: frame.img,
                                phase: storeSectionPhase,
                                kind: 'store',
                                isVideo: frame.isVideo,
                              });
                            }
                          }}
                        >
                          <img src={frame.img} alt={isZh ? frame.labelZh : frame.labelEn} loading="lazy" />
                          {storeSectionPhase === 'making' && <span className="om-ads-progress-slot-shimmer" aria-hidden="true" />}
                          {cardBadgeLabel(storeSectionPhase) && (
                            <span className="om-ads-sample-corner-tag" data-phase={storeSectionPhase}>
                              {cardBadgeLabel(storeSectionPhase)}
                            </span>
                          )}
                          <span className="om-ads-preview-zoom-hint" aria-hidden="true">
                            <RemixIcon name="fullscreen-line" size={12} />
                            <span>{isZh ? '放大预览' : 'Preview'}</span>
                          </span>
                          {frame.isVideo && (
                            <span className="om-ads-video-play-badge om-ads-video-play-badge--sm" aria-hidden="true">
                              <RemixIcon name="play-fill" size={16} />
                            </span>
                          )}
                          <span className="om-ads-plat-ratio-tag" lang="en">{frame.spec}</span>
                        </div>
                        <div className="om-ads-store-asset-foot">
                          <div>
                            <strong>{isZh ? frame.labelZh : frame.labelEn}</strong>
                            <span lang="en">· {frame.spec}</span>
                          </div>
                          <small>{isZh ? frame.noteZh : frame.noteEn}</small>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>

                <section
                  ref={socialPreviewRef}
                  className="om-ads-platform-block"
                  data-phase={socialSectionPhase}
                  aria-label={isZh ? '社交媒体素材' : 'Social assets'}
                >
                  <div className="om-ads-platform-block-head">
                    <div className="om-ads-platform-title-wrap">
                      <h3>{isZh ? '社交媒体图片与配文' : 'Social Media Assets & Copy'}</h3>
                      <span className="om-ads-phase-pill" data-phase={socialSectionPhase}>
                        {socialSectionPhase === 'making' && <RemixIcon name="loader-4-line" size={11} className="om-studio-handoff-spin" />}
                        {socialSectionPhase === 'ready' && <RemixIcon name="check-line" size={11} />}
                        {phaseLabel(socialSectionPhase)}
                      </span>
                    </div>
                    <span>{isZh ? '按各平台比例自动延展画面与宣发配文' : 'Native ratio crops and platform-ready captions'}</span>
                  </div>

                  <div className="om-ads-social-mockup-grid">
                    {socialPlatformCards.map(post => (
                      <article key={post.id} className="om-ads-social-mockup-card">
                        <header className="om-ads-social-mockup-head">
                          <SocialPlatformGlyph platform={post.platform} size="md" />
                          <div className="om-ads-social-mockup-author">
                            <strong>{post.handle}</strong>
                            <span>{post.platformLabel}</span>
                          </div>
                          <Button
                            variant="plain"
                            type="button"
                            className="om-ads-social-copy-btn"
                            aria-label={isZh ? `复制 ${post.platformLabel} 文案` : `Copy ${post.platformLabel} copy`}
                            onClick={() => void copyText(`${post.title}\n\n${post.body}\n\n${post.tags}`, post.platformLabel)}
                          >
                            <RemixIcon name="file-copy-line" size={12} />
                          </Button>
                        </header>
                        <div
                          className={`om-ads-plat-media om-ads-clickable-preview ${post.aspectClass}`}
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            openDeliveryPreview({
                              id: post.id,
                              title: `${post.platformLabel} · ${post.ratio}`,
                              subtitle: post.title,
                              ratio: post.ratio,
                              img: post.img,
                              phase: socialSectionPhase,
                              kind: 'social',
                              platform: post.platform,
                              platformLabel: post.platformLabel,
                              handle: post.handle,
                              copyText: post.body,
                              tags: post.tags,
                              isVideo: post.isVideo,
                            })
                          }
                          onKeyDown={event => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              openDeliveryPreview({
                                id: post.id,
                                title: `${post.platformLabel} · ${post.ratio}`,
                                subtitle: post.title,
                                ratio: post.ratio,
                                img: post.img,
                                phase: socialSectionPhase,
                                kind: 'social',
                                platform: post.platform,
                                platformLabel: post.platformLabel,
                                handle: post.handle,
                                copyText: post.body,
                                tags: post.tags,
                                isVideo: post.isVideo,
                              });
                            }
                          }}
                        >
                          <img src={post.img} alt={post.title} loading="lazy" />
                          <span className="om-ads-plat-ratio-tag" lang="en">{post.ratio}</span>
                        </div>
                        <div className="om-ads-social-mockup-body">
                          <strong>{post.title}</strong>
                          <p>{post.body}</p>
                          <span className="om-ads-social-mockup-tags">{post.tags}</span>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              </>
            )}
          </div>
        </section>

        {/* RIGHT PANEL: Simplified Super Agent Chat & Direct Config Rail (No 3-step form maze) */}
        <aside className="om-ads-inspector om-ads-inspector--clean om-ads-inspector--agent" aria-label={isZh ? 'Super Agent 宣发助手' : 'Super Agent Rail'}>
          <div className="om-ads-inspector-body om-ads-inspector-body--compact">
            {/* 1. Source Picker (Full-Width Segmented Mode Switch + OpenGame / Photo / URL) */}
            <div className="om-ads-rail-block">
              <div className="om-ads-source-switch om-ads-source-switch--full" role="tablist" aria-label={isZh ? '素材导入方式' : 'Import mode'}>
                {gameStudioEnabled && (
                  <Button
                    variant="plain"
                    type="button"
                    role="tab"
                    aria-selected={sourceMode === 'game'}
                    onClick={() => setSourceMode('game')}
                  >
                    {isZh ? '我的游戏' : 'Games'}
                  </Button>
                )}
                {usesProduct && (
                  <Button
                    variant="plain"
                    type="button"
                    role="tab"
                    aria-selected={sourceMode === 'upload'}
                    onClick={() => setSourceMode('upload')}
                  >
                    {isZh ? '上传素材' : 'Upload'}
                  </Button>
                )}
                <Button
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={sourceMode === 'url'}
                  onClick={() => setSourceMode('url')}
                >
                  {isZh ? '粘贴链接' : 'URL'}
                </Button>
              </div>

              {sourceMode === 'game' ? (
                <div className="om-ads-game-picker-wrap">
                  <div className="om-ads-rail-subhead om-ads-rail-subhead--compact">
                    <span className="om-ads-rail-subhead-title">
                      <span>
                        {myCreatedGamesCount > 0
                          ? isZh
                            ? `OpenGame · 含 ${myCreatedGamesCount} 款我的创作`
                            : `OpenGame · ${myCreatedGamesCount} mine`
                          : isZh
                            ? 'OpenGame 游戏库'
                            : 'OpenGame Library'}
                      </span>
                      {gameStudioEnabled && (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-ads-sync-icon-btn"
                          aria-label={isZh ? '同步游戏工作室作品' : 'Refresh games from Game Studio'}
                          title={isZh ? '从游戏工作室同步最新作品' : 'Sync latest games from Game Studio'}
                          disabled={syncingOpenGames}
                          onClick={() => void refreshOpenGames(true)}
                        >
                          <RemixIcon
                            name="refresh-line"
                            size={13}
                            className={syncingOpenGames ? 'om-studio-handoff-spin' : undefined}
                          />
                        </Button>
                      )}
                    </span>
                    {openGameChoices.length > 4 && (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-game-more-btn"
                        onClick={() => setShowAllOpenGames(v => !v)}
                      >
                        {showAllOpenGames
                          ? isZh ? '收起' : 'Less'
                          : isZh ? `全部 (${openGameChoices.length})` : `All (${openGameChoices.length})`}
                      </Button>
                    )}
                  </div>
                  <div
                    className={
                      showAllOpenGames
                        ? 'om-ads-game-picker om-ads-game-picker--expanded'
                        : 'om-ads-game-picker'
                    }
                    role="listbox"
                    aria-label={isZh ? '选择我的游戏' : 'Pick your game'}
                  >
                    {visibleOpenGames.map(game => {
                      const activeGame = selectedGameId === game.id;
                      return (
                        <Button
                          key={game.id}
                          variant="plain"
                          type="button"
                          role="option"
                          aria-selected={activeGame}
                          className="om-ads-game-option"
                          onClick={() => applyOpenGamePreset(game)}
                        >
                          <img src={game.poster} alt="" className="om-ads-game-option-thumb" />
                          <span className="om-ads-game-option-copy">
                            <strong>{game.title}</strong>
                            <small>
                              {game.source === 'mine'
                                ? isZh ? `我的创作 · ${game.genreZh}` : `Mine · ${game.genreEn}`
                                : isZh ? game.genreZh : game.genreEn}
                            </small>
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ) : sourceMode === 'upload' && usesProduct ? (
                <StudioProductPicker selected={product} onSelect={next => void selectProduct(next)} toast={toast} />
              ) : (
                <div className="om-ads-url-wrap">
                  <div className="om-ads-compact-url">
                    <RemixIcon name="link" size={13} />
                    <input
                      type="text"
                      value={quickUrl}
                      placeholder={isZh ? '粘贴 Steam / TapTap 或商品官网链接…' : 'Paste Steam / TapTap or product URL…'}
                      onChange={event => setQuickUrl(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          handleImportUrl();
                        }
                      }}
                    />
                    <Button
                      variant="plain"
                      type="button"
                      className="om-ads-compact-url-btn"
                      disabled={!quickUrl.trim()}
                      onClick={() => handleImportUrl()}
                    >
                      {isZh ? '应用' : 'Apply'}
                    </Button>
                  </div>
                  {(urlSamples[0] || presets.length > 0) && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-ads-rail-link om-ads-rail-link--sample"
                      onClick={() => (urlSamples[0] ? handleImportUrl(urlSamples[0].url) : applyFirstPreset())}
                    >
                      {isZh ? '没有链接？点此试填示例' : 'Try sample brief'}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* 2. Structured Marketing Deliverables Checklist */}
            <div className="om-ads-rail-block om-ads-rail-block--divided">
              <div className="om-ads-rail-subhead">
                <span>{isZh ? '宣发物料' : 'Deliverables'}</span>
                <span className="om-ads-collapse-summary">
                  {isZh
                    ? `已选 ${activeDeliverySlots.length}/${deliverySlots.length} 类`
                    : `${activeDeliverySlots.length}/${deliverySlots.length} selected`}
                </span>
              </div>

              <div className="om-ads-deliv-checklist">
                {isGameMode
                  ? deliverySlots.map(slot => (
                      <Button
                        key={slot.id}
                        variant="plain"
                        type="button"
                        role="checkbox"
                        aria-checked={slot.included}
                        className="om-ads-deliv-row"
                        data-studio-choose={slot.stepId ?? slot.id}
                        data-included={slot.included ? 'true' : 'false'}
                        onClick={() => toggleGameDeliverySlot(slot.id as GameDeliverySlotId)}
                      >
                        <span className="om-ads-deliv-check" data-checked={slot.included ? 'true' : undefined}>
                          {slot.included && <RemixIcon name="check-line" size={11} aria-hidden="true" />}
                        </span>
                        <span className="om-ads-deliv-row-copy">
                          <strong>{isZh ? slot.zh : slot.en}</strong>
                          <small>{isZh ? slot.specZh : slot.specEn}</small>
                        </span>
                        {(isZh ? slot.qtyZh : slot.qtyEn) && (
                          <span className="om-ads-deliv-row-qty">
                            {isZh ? slot.qtyZh : slot.qtyEn}
                          </span>
                        )}
                      </Button>
                    ))
                  : deliverables.map(step => {
                      const included = run?.steps[step.id]?.status !== 'skipped';
                      const metaSpec = isZh
                        ? studio.deliverableMeta[step.id]?.zhQuantity
                        : studio.deliverableMeta[step.id]?.quantity;
                      return (
                        <Button
                          key={step.id}
                          variant="plain"
                          type="button"
                          role="checkbox"
                          aria-checked={included}
                          disabled={toggling !== null}
                          className="om-ads-deliv-row"
                          data-studio-choose={step.id}
                          data-included={included ? 'true' : 'false'}
                          onClick={() => void toggleDeliverable(step.id, !included)}
                        >
                          <span className="om-ads-deliv-check" data-checked={included ? 'true' : undefined}>
                            {included && <RemixIcon name="check-line" size={11} aria-hidden="true" />}
                          </span>
                          <span className="om-ads-deliv-row-copy">
                            <strong>{t(step.title)}</strong>
                            {metaSpec && <small>{metaSpec}</small>}
                          </span>
                        </Button>
                      );
                    })}
              </div>

              {!isGameMode && (
                <>
                  <Button
                    variant="plain"
                    type="button"
                    className="om-ads-collapse-row"
                    aria-expanded={showSpecDrawer}
                    onClick={() => setShowSpecDrawer(v => !v)}
                  >
                    <span>{isZh ? '输出尺寸规格' : 'Output ratios'}</span>
                    <span className="om-ads-collapse-summary">
                      {activeSpecSummary}
                      <RemixIcon name="arrow-down-s-line" size={14} className={showSpecDrawer ? 'om-ads-chevron-flipped' : undefined} />
                    </span>
                  </Button>

                  {showSpecDrawer && (
                    <div className="om-ads-spec-drawer">
                      <div className="om-ads-rail-subhead">
                        <span>{isZh ? '输出尺寸规格' : 'Output ratios'}</span>
                        <Button
                          variant="plain"
                          type="button"
                          className="om-ads-pack-all-toggle"
                          aria-pressed={outputSizePack === 'multi-channel'}
                          onClick={() => setOutputSizePack(prev => (prev === 'multi-channel' ? 'single' : 'multi-channel'))}
                        >
                          {outputSizePack === 'multi-channel'
                            ? isZh ? '已选全渠道 3 尺寸' : 'All 3 selected'
                            : isZh ? '全渠道 3 尺寸打包' : 'Bundle all 3'}
                        </Button>
                      </div>

                      <div className="om-ads-size-spec-list om-ads-size-spec-list--compact" role="radiogroup" aria-label={isZh ? '输出尺寸规范' : 'Output size specs'}>
                        {COMMERCE_SIZE_SPECS.map(spec => {
                          const activeSpec = outputSizePack === 'multi-channel' || selectedCommerceSpecId === spec.id;
                          return (
                            <Button
                              key={spec.id}
                              variant="plain"
                              type="button"
                              role="radio"
                              aria-checked={activeSpec}
                              className="om-ads-size-spec-row"
                              onClick={() => {
                                setOutputSizePack('single');
                                setSelectedCommerceSpecId(spec.id);
                              }}
                            >
                              <span className="om-ads-size-spec-glyph" aria-hidden="true">
                                <i data-ratio={spec.ratio} />
                              </span>
                              <span className="om-ads-size-spec-copy">
                                <span className="om-ads-size-spec-head">
                                  <strong>{isZh ? spec.zhTitle : spec.enTitle}</strong>
                                  <span className="om-ads-size-spec-ratio" lang="en">· {spec.ratio}</span>
                                </span>
                                <small>{isZh ? spec.zhDesc : spec.enDesc}</small>
                              </span>
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}

              {scenario.id === 'black-friday' && !isGameMode && (
                <>
                  <Button
                    variant="plain"
                    type="button"
                    className="om-ads-collapse-row"
                    aria-expanded={showOfferFields}
                    onClick={() => setShowOfferFields(v => !v)}
                  >
                    <span>{isZh ? '促销价格与折扣码' : 'Offer & promo code'}</span>
                    <span className="om-ads-collapse-summary">
                      {values.salePrice || values.promoCode
                        ? [values.salePrice, values.promoCode].filter(Boolean).join(' · ')
                        : (isZh ? '选填' : 'Optional')}
                      <RemixIcon name="arrow-down-s-line" size={14} className={showOfferFields ? 'om-ads-chevron-flipped' : undefined} />
                    </span>
                  </Button>
                  {showOfferFields && (
                    <div className="om-studio-offer-grid">
                      <label>
                        <span>{isZh ? '活动价' : 'Sale'}</span>
                        <FieldInput density="compact" value={values.salePrice ?? ''} placeholder="¥599" onChange={e => update({ salePrice: e.target.value })} />
                      </label>
                      <label>
                        <span>{isZh ? '原价' : 'Was'}</span>
                        <FieldInput density="compact" value={values.originalPrice ?? ''} placeholder="¥999" onChange={e => update({ originalPrice: e.target.value })} />
                      </label>
                      <label>
                        <span>{isZh ? '折扣码' : 'Code'}</span>
                        <FieldInput density="compact" value={values.promoCode ?? ''} placeholder="BF40" onChange={e => update({ promoCode: e.target.value })} />
                      </label>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Clean Bottom Action Zone: Optional Prompt + Primary CTA + Live Status */}
            <div className="om-ads-inspector-footer om-ads-inspector-footer--sticky">
              <div className="om-ads-rail-subhead om-ads-composer-label">
                <span>{isZh ? '补充说明或微调' : 'Notes & refinements'}</span>
                <span className="om-ads-collapse-summary">{isZh ? '选填' : 'Optional'}</span>
              </div>
              <div className="om-ads-agent-composer-box">
                <textarea
                  ref={agentTextareaRef}
                  className="om-ads-agent-composer-input"
                  rows={3}
                  aria-label={isZh ? '补充宣发卖点或微调指令' : 'Campaign brief or tweak instruction'}
                  value={agentChatInput}
                  placeholder={
                    isZh
                      ? '输入卖点或单张修改要求（如“把 Steam 封面标题区留大”），不填直接按当前游戏生成…'
                      : 'Optional brief or tweak (e.g. brighter lighting, wider title space)…'
                  }
                  onChange={event => setAgentChatInput(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void handleAgentSubmit();
                    }
                  }}
                />
              </div>

              <Button
                variant="plain"
                type="button"
                className="om-ads-flow-primary-btn"
                disabled={making || isKitGenerating || toggling !== null}
                onClick={() => void handleAgentSubmit()}
              >
                <RemixIcon name="sparkling-line" size={14} />
                <span>
                  {isKitGenerating
                    ? isZh
                      ? `Super Agent 正在生成 (${readySlotCount}/${activeDeliverySlots.length})…`
                      : `Generating (${readySlotCount}/${activeDeliverySlots.length})…`
                    : activeDeliverySlots.length === 1
                      ? isZh
                        ? `一键生成 · ${activeDeliverySlots[0].zh}`
                        : `Generate · ${activeDeliverySlots[0].en}`
                      : isZh
                        ? `一键生成整套 · ${activeDeliverySlots.length} 类`
                        : `Generate Full Kit · ${activeDeliverySlots.length}`}
                </span>
              </Button>

              {!isDemoRunning && !allSelectedReady && !agentTask && handedOffAt === null && (
                <p className="om-ads-cta-footnote">
                  {isZh ? `预计${studio.zhEtaLabel} · 做好一样立刻在左侧显示` : `~${studio.etaLabel} · Results stream live on the left`}
                </p>
              )}

              {(isDemoRunning || allSelectedReady) && !agentTask && (
                <div className="om-studio-handoff om-studio-handoff--live" role="status" data-agent-task={isDemoRunning ? 'running' : 'done'}>
                  <RemixIcon
                    name={isDemoRunning ? 'loader-4-line' : 'checkbox-circle-line'}
                    size={14}
                    className={isDemoRunning ? 'om-studio-handoff-spin' : undefined}
                  />
                  <span>
                    {isDemoRunning
                      ? isZh ? 'Super Agent 正在后台生成整套，做好一样就会显示一样。' : 'Super Agent is generating in the background…'
                      : isZh ? 'Super Agent 已完成生成，点击左侧任意卡片可预览或微调。' : 'Super Agent finished generating your kit.'}
                  </span>
                  {onOpenAgentChat && (
                    <Button variant="plain" size="sm" onClick={() => onOpenAgentChat('latest')}>
                      {isZh ? '查看过程' : 'See process'}
                    </Button>
                  )}
                </div>
              )}

              {agentTask && (
                <div className="om-studio-handoff" role="status" data-agent-task={agentTask.state}>
                  <RemixIcon name={agentTask.state === 'running' ? 'loader-4-line' : 'checkbox-circle-line'} size={14} className={agentTask.state === 'running' ? 'om-studio-handoff-spin' : undefined} />
                  <span>{t(agentTaskMessages[agentTask.state])}</span>
                  {onOpenAgentChat && <Button variant="plain" size="sm" onClick={() => onOpenAgentChat(agentTask.chatId)}>{t('See the process')}</Button>}
                </div>
              )}
              {handedOffAt !== null && (
                <div className="om-studio-handoff" role="status">
                  <RemixIcon name="checkbox-circle-line" size={14} />
                  <span>{t('Copied. Paste it into your connected Agent and the kit fills in below as it is made.')}</span>
                  <Button variant="plain" size="sm" onClick={() => onOpenMcp()}>{t('Connect an Agent')}</Button>
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Frameless Floating Platform & Raw Preview Lightbox */}
      {previewDeliveryItem && (
        <div
          className="om-showcase-lightbox om-ads-delivery-lightbox om-ads-preview-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={previewDeliveryItem.title}
          onClick={() => setPreviewDeliveryItem(null)}
        >
          <Button
            variant="plain"
            type="button"
            className="om-ads-preview-close-btn"
            aria-label={t('Close')}
            onClick={event => {
              event.stopPropagation();
              setPreviewDeliveryItem(null);
            }}
          >
            <RemixIcon name="close-line" size={18} />
          </Button>

          <div className="om-ads-preview-shell" onClick={event => event.stopPropagation()}>
            <div className="om-ads-preview-topbar">
              <div className="om-ads-delivery-view-switch om-ads-preview-pill-tabs" role="tablist" aria-label={isZh ? '预览模式' : 'Preview mode'}>
                {previewDeliveryItem.kind === 'store' ? (
                  <>
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={previewLightboxMode === 'steam'}
                      className="om-ads-delivery-tab"
                      onClick={() => selectLightboxMode('steam')}
                    >
                      Steam
                    </Button>
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={previewLightboxMode === 'taptap'}
                      className="om-ads-delivery-tab"
                      onClick={() => selectLightboxMode('taptap')}
                    >
                      TapTap
                    </Button>
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={previewLightboxMode === 'safezone'}
                      className="om-ads-delivery-tab"
                      onClick={() => selectLightboxMode('safezone')}
                    >
                      {isZh ? '安全区' : 'Safe Zone'}
                    </Button>
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={previewLightboxMode === 'raw'}
                      className="om-ads-delivery-tab"
                      onClick={() => selectLightboxMode('raw')}
                    >
                      {isZh ? '原图' : 'Raw'}
                    </Button>
                  </>
                ) : (
                  <>
                    {previewDeliveryItem.kind === 'social' && (
                      <>
                        <Button
                          variant="plain"
                          type="button"
                          role="tab"
                          aria-selected={previewLightboxMode === 'social'}
                          className="om-ads-delivery-tab"
                          onClick={() => selectLightboxMode('social')}
                        >
                          {isZh ? '平台样机' : 'Platform'}
                        </Button>
                        <Button
                          variant="plain"
                          type="button"
                          role="tab"
                          aria-selected={previewLightboxMode === 'safezone'}
                          className="om-ads-delivery-tab"
                          onClick={() => selectLightboxMode('safezone')}
                        >
                          {isZh ? '安全区' : 'Safe Zone'}
                        </Button>
                      </>
                    )}
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={previewLightboxMode === 'raw'}
                      className="om-ads-delivery-tab"
                      onClick={() => selectLightboxMode('raw')}
                    >
                      {isZh ? '原图' : 'Raw'}
                    </Button>
                  </>
                )}
              </div>
            </div>

            <div className="om-ads-preview-stage">
              {previewLightboxMode === 'raw' ? (
                <div className="om-ads-lightbox-raw-frame">
                  {previewDeliveryItem.videoUrl ? (
                    <video
                      src={previewDeliveryItem.videoUrl}
                      poster={previewDeliveryItem.img}
                      controls
                      autoPlay
                      playsInline
                      className="om-ads-lightbox-video"
                    />
                  ) : (
                    <img src={previewDeliveryItem.img} alt={previewDeliveryItem.title} />
                  )}
                  <span className="om-ads-plat-ratio-tag" lang="en">{previewDeliveryItem.ratio}</span>
                </div>
              ) : previewLightboxMode === 'social' && previewDeliveryItem.kind === 'social' ? (
                previewDeliveryItem.platform === 'xiaohongshu' ? (
                  <div className="om-ads-pf-xhs om-ads-pf-canvas">
                    <img src={platformPreviewFrames.xiaohongshu} alt="" className="om-ads-pf-bg" />
                    <div className="om-ads-pf-xhs-media">
                      <img src={previewDeliveryItem.img} alt={previewDeliveryItem.title} />
                    </div>
                    <div className="om-ads-pf-xhs-avatar">
                      <img src={primaryGameVisual} alt="" />
                    </div>
                    <div className="om-ads-pf-xhs-author">{previewDeliveryItem.handle}</div>
                    <div className="om-ads-pf-xhs-content">
                      <strong>{previewDeliveryItem.subtitle}</strong>
                      {previewDeliveryItem.copyText && <p>{previewDeliveryItem.copyText}</p>}
                      {previewDeliveryItem.tags && <span>{previewDeliveryItem.tags}</span>}
                    </div>
                  </div>
                ) : previewDeliveryItem.platform === 'tiktok' ? (
                  <div className="om-ads-pf-douyin om-ads-pf-canvas">
                    <img src={platformPreviewFrames.douyin} alt="" className="om-ads-pf-bg" />
                    <div className="om-ads-pf-douyin-video">
                      {previewDeliveryItem.videoUrl ? (
                        <video src={previewDeliveryItem.videoUrl} poster={previewDeliveryItem.img} controls autoPlay muted playsInline />
                      ) : (
                        <img src={previewDeliveryItem.img} alt={previewDeliveryItem.title} />
                      )}
                    </div>
                    <div className="om-ads-pf-douyin-avatar">
                      <img src={primaryGameVisual} alt="" />
                    </div>
                    <div className="om-ads-pf-douyin-caption">
                      <strong>@{previewDeliveryItem.handle}</strong>
                      <p>{previewDeliveryItem.copyText || previewDeliveryItem.subtitle}</p>
                      {previewDeliveryItem.tags && <span>{previewDeliveryItem.tags}</span>}
                    </div>
                  </div>
                ) : (
                  <div className="om-ads-pf-x om-ads-pf-canvas">
                    <img src={platformPreviewFrames.x} alt="" className="om-ads-pf-bg" />
                    <div className="om-ads-pf-x-avatar">
                      <img src={primaryGameVisual} alt="" />
                    </div>
                    <div className="om-ads-pf-x-author">
                      <strong>{activeGameTitle}</strong>
                      <span lang="en">{previewDeliveryItem.handle}</span>
                    </div>
                    <div className="om-ads-pf-x-text">
                      <p>{previewDeliveryItem.copyText || previewDeliveryItem.subtitle}</p>
                      {previewDeliveryItem.tags && <span>{previewDeliveryItem.tags}</span>}
                    </div>
                    <div className="om-ads-pf-x-media">
                      <img src={previewDeliveryItem.img} alt={previewDeliveryItem.title} />
                    </div>
                  </div>
                )
              ) : previewLightboxMode === 'safezone' ? (
                <div className="om-ads-safezone-wrap" data-kind={previewDeliveryItem.safeZoneKind ?? 'hero-16-9'}>
                  <div className="om-ads-safezone-stage" data-kind={previewDeliveryItem.safeZoneKind ?? 'hero-16-9'}>
                    {previewDeliveryItem.videoUrl ? (
                      <video
                        src={previewDeliveryItem.videoUrl}
                        poster={previewDeliveryItem.img}
                        controls
                        autoPlay
                        playsInline
                        className="om-ads-safezone-media"
                      />
                    ) : (
                      <img src={previewDeliveryItem.img} alt={previewDeliveryItem.title} className="om-ads-safezone-media" />
                    )}

                    {/* Platform-Specific Official Safe Zone Guides */}
                    {previewDeliveryItem.safeZoneKind === 'icon-squircle' && (
                      <div className="om-ads-sz-overlay" data-sz-kind="icon" aria-hidden="true">
                        <div className="om-ads-sz-squircle" />
                        <div className="om-ads-sz-core">
                          <span>{isZh ? '核心安全区' : 'Core Safe Area'}</span>
                        </div>
                      </div>
                    )}
                    {previewDeliveryItem.safeZoneKind === 'gp-banner' && (
                      <div className="om-ads-sz-overlay" data-sz-kind="gp" aria-hidden="true">
                        <div className="om-ads-sz-inset-box">
                          <span>{isZh ? 'Google Play 1024×500 文字与主体安全区' : 'Google Play 1024×500 Safe Zone'}</span>
                        </div>
                        <div className="om-ads-sz-occlusion-bottom">
                          <span>{isZh ? '底部图标/渐变融合区（避开关键文案）' : 'Bottom fade & icon overlap'}</span>
                        </div>
                      </div>
                    )}
                    {previewDeliveryItem.safeZoneKind === 'vertical-cover' && (
                      <div className="om-ads-sz-overlay" data-sz-kind="vertical" aria-hidden="true">
                        <div className="om-ads-sz-inset-box">
                          <span>{isZh ? '2:3 · 600×900 主视觉安全区' : '2:3 · 600×900 Key Art Zone'}</span>
                        </div>
                        <div className="om-ads-sz-occlusion-bottom">
                          <span>{isZh ? '底部角标 / 播放按钮遮挡区' : 'Bottom badge & Play button zone'}</span>
                        </div>
                      </div>
                    )}
                    {(previewDeliveryItem.safeZoneKind === 'hero-16-9' || previewDeliveryItem.safeZoneKind === 'x-16-9' || !previewDeliveryItem.safeZoneKind) && (
                      <div className="om-ads-sz-overlay" data-sz-kind="hero" aria-hidden="true">
                        <div className="om-ads-sz-capsule-crop">
                          <span>
                            {previewDeliveryItem.safeZoneKind === 'x-16-9'
                              ? isZh ? 'X 信息流 16:9 无裁切安全区 (1600×900)' : 'X 16:9 Uncropped Timeline Zone (1600×900)'
                              : isZh ? 'Steam 920×430 胶囊与 TapTap 16:9 核心安全区' : 'Steam 920×430 & TapTap 16:9 Safe Zone'}
                          </span>
                        </div>
                      </div>
                    )}
                    {previewDeliveryItem.safeZoneKind === 'xhs-3-4' && (
                      <div className="om-ads-sz-overlay" data-sz-kind="xhs" aria-hidden="true">
                        <div className="om-ads-sz-inset-box">
                          <span>{isZh ? '小红书 3:4 (1242×1660) 核心视觉区' : 'Xiaohongshu 3:4 (1242×1660) Safe Zone'}</span>
                        </div>
                        <div className="om-ads-sz-occlusion-bottom">
                          <span>{isZh ? '底部标题 / 昵称 / 点赞遮挡区' : 'Bottom title & author overlay'}</span>
                        </div>
                      </div>
                    )}
                    {previewDeliveryItem.safeZoneKind === 'tiktok-9-16' && (
                      <div className="om-ads-sz-overlay" data-sz-kind="tiktok" aria-hidden="true">
                        <div className="om-ads-sz-occlusion-top">
                          <span>{isZh ? '顶部导航避让区 (10%)' : 'Top nav (10%)'}</span>
                        </div>
                        <div className="om-ads-sz-occlusion-right">
                          <span>{isZh ? '右侧互动栏' : 'Action rail'}</span>
                        </div>
                        <div className="om-ads-sz-tiktok-safe">
                          <span>{isZh ? '9:16 (1080×1920) 主体与字幕安全区' : '9:16 (1080×1920) Safe Zone'}</span>
                        </div>
                        <div className="om-ads-sz-occlusion-bottom om-ads-sz-occlusion-bottom--tall">
                          <span>{isZh ? '底部文案 / 话题 / 转化条遮挡区 (24%)' : 'Bottom caption & CTA zone (24%)'}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="om-ads-safezone-caption">
                    {previewDeliveryItem.copyText ? (
                      <>
                        <strong>{previewDeliveryItem.subtitle}</strong>
                        <p>{previewDeliveryItem.copyText}</p>
                        {previewDeliveryItem.tags && <span className="om-ads-safezone-tags">{previewDeliveryItem.tags}</span>}
                      </>
                    ) : (
                      <span>
                        {previewDeliveryItem.safeZoneKind === 'icon-squircle'
                          ? isZh ? '官方规范：上传 1024×1024 / 512×512 直角原图，App Store 与 TapTap 端内将自动按约 22.5% 半径裁切圆角（无透明通道）' : 'Upload square artwork; App Store & TapTap auto-apply rounded corners (~22.5% radius)'
                          : previewDeliveryItem.safeZoneKind === 'gp-banner'
                            ? isZh ? '官方规范：Google Play 必填 Feature Graphic（1024×500，24-bit PNG / JPG 无透明通道），核心视觉居中避开底部渐变区' : 'Google Play required Feature Graphic (1024×500, no alpha)'
                            : previewDeliveryItem.safeZoneKind === 'vertical-cover'
                              ? isZh ? '官方规范：Steam 游戏库与 TapTap 竖版封皮为 2:3（600×900），请保持主角与 Logo 居中偏上' : 'Steam Library & TapTap vertical capsule is 2:3 (600×900)'
                              : previewDeliveryItem.subtitle}
                      </span>
                    )}
                  </div>
                </div>
              ) : previewLightboxMode === 'taptap' ? (
                <div className="om-ads-taptap-pc om-ads-pf-canvas">
                  <img src={platformPreviewFrames.taptap} alt="" className="om-ads-pf-bg" />
                  <div className="om-ads-pf-taptap-pc-hero">
                    {previewDeliveryItem.videoUrl ? (
                      <video src={previewDeliveryItem.videoUrl} poster={primaryGameVisual} controls muted playsInline />
                    ) : (
                      <img src={storeGalleryFrames[lightboxStoreIdx]?.img ?? primaryGameVisual} alt={activeGameTitle} />
                    )}
                    <span className="om-ads-pf-spec-tag" lang="en">16:9 · 1920×1080</span>
                  </div>
                  <div className="om-ads-pf-taptap-pc-icon" data-focused={previewDeliveryItem.id === 'cover-icon' ? 'true' : undefined}>
                    <img src={primaryGameVisual} alt="" />
                  </div>
                  <div className="om-ads-pf-taptap-pc-title">{activeGameTitle}</div>
                </div>
              ) : (
                <div className="om-ads-steam-preview om-ads-pf-canvas">
                  <img src={platformPreviewFrames.steam} alt="" className="om-ads-pf-bg" />
                  <div className="om-ads-pf-steam-title">{activeGameTitle}</div>
                  <div className="om-ads-pf-steam-main">
                    {storeGalleryFrames[lightboxStoreIdx]?.isVideo && realVideoUrls[0] ? (
                      <video src={realVideoUrls[0]} poster={storeGalleryFrames[lightboxStoreIdx]?.img} controls muted playsInline />
                    ) : (
                      <img
                        src={storeGalleryFrames[lightboxStoreIdx]?.img ?? previewDeliveryItem.img}
                        alt={previewDeliveryItem.title}
                      />
                    )}
                    {storeGalleryFrames[lightboxStoreIdx]?.isVideo && !realVideoUrls[0] && (
                      <span className="om-ads-video-play-badge" aria-hidden="true">
                        <RemixIcon name="play-fill" size={18} />
                      </span>
                    )}
                  </div>
                  <div className="om-ads-pf-steam-strip">
                    {storeGalleryFrames.map((f, idx) => (
                      <Button
                        key={f.id}
                        variant="plain"
                        type="button"
                        className="om-ads-steam-thumb"
                        aria-selected={lightboxStoreIdx === idx}
                        onClick={() => setLightboxStoreIdx(idx)}
                      >
                        <img src={f.img} alt="" />
                        {f.isVideo && (
                          <span className="om-ads-store-thumb-play" aria-hidden="true">
                            <RemixIcon name="play-fill" size={10} />
                          </span>
                        )}
                      </Button>
                    ))}
                  </div>
                  <div className="om-ads-pf-steam-capsule">
                    <img src={primaryGameVisual} alt="" />
                    <span className="om-ads-pf-spec-tag" lang="en">920×430</span>
                  </div>
                  <p className="om-ads-pf-steam-snippet">
                    {values.idea?.trim() || (isZh ? `${activeOpenGame.heroZh}，探索${activeOpenGame.settingZh}，体验${activeOpenGame.moodZh}。` : `${activeOpenGame.heroEn} in ${activeOpenGame.settingEn}.`)}
                  </p>
                </div>
              )}
            </div>

            <footer className="om-ads-preview-dock">
              <div className="om-ads-preview-dock-info">
                <strong>{previewDeliveryItem.title}</strong>
              </div>
              <span className="om-ads-preview-dock-sep" aria-hidden="true" />
              <div className="om-ads-delivery-lightbox-actions">
                <a
                  href={previewDeliveryItem.img}
                  download={previewDeliveryItem.kind === 'design' ? '' : `${activeGameSlug}-${previewDeliveryItem.id}.webp`}
                  className="om-ads-lightbox-dl-link"
                >
                  <RemixIcon name="download-2-line" size={13} />
                  <span>{isZh ? '下载' : 'Download'}</span>
                </a>
                {previewDeliveryItem.kind === 'store' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<RemixIcon name="folder-open-line" size={13} />}
                    onClick={() => {
                      setPreviewDeliveryItem(null);
                      setExportDialogOpen(true);
                    }}
                  >
                    {isZh ? '按渠道打包' : 'Channel Pack'}
                  </Button>
                )}
                {previewDeliveryItem.copyText && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<RemixIcon name="file-copy-line" size={13} />}
                    onClick={() =>
                      void copyText(
                        [previewDeliveryItem.subtitle, previewDeliveryItem.copyText, previewDeliveryItem.tags].filter(Boolean).join('\n\n'),
                        previewDeliveryItem.title,
                      )
                    }
                  >
                    {isZh ? '复制文案' : 'Copy copy'}
                  </Button>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  icon={<RemixIcon name="sparkling-line" size={13} />}
                  onClick={() => refineItemWithAgent(previewDeliveryItem)}
                >
                  {isZh ? '单改这一张' : 'Refine this'}
                </Button>
              </div>
            </footer>
          </div>
        </div>
      )}

      {/* Channel-Structured Store Publishing Export Dialog */}
      {exportDialogOpen && (
        <div
          className="om-showcase-lightbox om-ads-delivery-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={isZh ? '按渠道规范导出上架素材' : 'Export store channel packages'}
          onClick={() => setExportDialogOpen(false)}
        >
          <div className="om-ads-export-dialog" onClick={event => event.stopPropagation()}>
            <header className="om-ads-export-head">
              <div>
                <strong>{isZh ? '导出宣发素材' : 'Export Launch Assets'}</strong>
                <p>
                  {hasRealOutputs
                    ? isZh ? '打包下载本次生成的全部高清原图与视频' : 'Bundle all generated images & videos'
                    : isZh ? '示例态导出规格与文案清单，生成实产后直接打包成图' : 'Exports spec & copy checklist in sample mode; full bundle once generated'}
                </p>
              </div>
              <Button
                variant="plain"
                type="button"
                className="om-ads-export-close"
                aria-label={t('Close')}
                onClick={() => setExportDialogOpen(false)}
              >
                <RemixIcon name="close-line" size={16} />
              </Button>
            </header>

            <div className="om-ads-export-dialog-body">
              <div className="om-ads-export-channel-list">
                {exportChannelSpecs.map(ch => {
                  const checked = selectedExportChannels.includes(ch.id);
                  return (
                    <Button
                      key={ch.id}
                      variant="plain"
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      className="om-ads-export-channel-row"
                      onClick={() => toggleExportChannel(ch.id)}
                    >
                      <span className="om-ads-export-check" data-checked={checked ? 'true' : undefined}>
                        {checked && <RemixIcon name="check-line" size={11} />}
                      </span>
                      <span className="om-ads-export-channel-copy">
                        <strong>{isZh ? ch.titleZh : ch.titleEn}</strong>
                        <small>{isZh ? ch.filesZh : ch.filesEn}</small>
                      </span>
                      <span className="om-ads-export-channel-count">
                        {isZh ? `${ch.count} 项` : `${ch.count}`}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </div>

            <footer className="om-ads-export-foot">
              <span className="om-ads-export-foot-count">
                {isZh ? `已选 ${selectedExportChannels.length} 个渠道` : `${selectedExportChannels.length} channels`}
              </span>
              <Button
                variant="primary"
                size="sm"
                icon={<RemixIcon name="download-2-line" size={14} />}
                onClick={() => void handleConfirmChannelExport()}
              >
                {hasRealOutputs
                  ? isZh ? '打包导出全部成品' : 'Export All Assets'
                  : isZh ? '下载清单 (.txt)' : 'Download Checklist (.txt)'}
              </Button>
            </footer>
          </div>
        </div>
      )}

      {/* Real Generated Deliverable Preview Dialog */}
      <PoolItemPreviewDialog
        item={previewPoolItem}
        run={run}
        canUseInCurrentStep={false}
        onClose={() => setPreviewPoolItem(null)}
        onOpen={openRealOutputItem}
      />
    </div>
  );
}
