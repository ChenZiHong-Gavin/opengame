import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { ScenarioCategory, ScenarioId } from '../../../shared/scenarios';
import type { TechniqueStudio } from '../../../shared/studio-catalog';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { ensureActiveLocaleNamespaces, useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import type { AssetDraft } from '../motion/AssetComposer';
import {
  creativeStudios,
  mediaEditorDestination,
  type StudioDestination,
} from '../motion/creativeStudios';
import type { SkillParameters } from '../motion/skillCatalog';
import { setAdsStudioSeed, type GameDeliverySlotId } from './adsStudioSeed';
import { reportAdsClick, reportAdsHubPageView } from './adsTracking';
import {
  AdsTemplateCollection,
  type AdsVerticalTrack,
} from './AdsTemplateCollection';
import { AdsTemplateRecreateDialog, type RecreateSinglePayload } from './AdsTemplateRecreateDialog';
import { curatedAdArtwork, curatedAdTemplates, type CuratedAdTemplate } from './curatedAdTemplates';
import { curatedAdTemplatesExtra } from './curatedAdTemplatesExtra';
import { curatedConversionTemplates } from './curatedConversionTemplates';
import { GAME_TEMPLATE_PLACEMENT_BY_ID, gameMarketingArtwork, gameMarketingTemplates } from './gameMarketingTemplates';
import { flagshipSuiteTemplates } from './sTierAdTemplates';
import { scenarioCover } from './scenarioCovers';
import {
  studioScenes,
  studiosForScene,
  type StudioSceneId,
} from './scenarioStudios';
import '../../../packages/design-system/studio/discovery.css';
import '../motion/sceneDiscovery.css';
import '../design/design.css';
import './scenario.css';

const LazySkillsPage = lazy(() =>
  Promise.all([
    import('../motion/SkillsPage'),
    ensureActiveLocaleNamespaces(['skills', 'assets']).catch(() => {}),
  ]).then(([module]) => ({ default: module.SkillsPage })),
);

const SHORT_CARD_COPY: Record<
  ScenarioId,
  {
    index: string;
    icon: string;
    badgeEn: string;
    badgeZh: string;
    title: string;
    zhTitle: string;
    descEn: string;
    descZh: string;
    parts: readonly string[];
    zhParts: readonly string[];
  }
> = {
  'black-friday': {
    index: '01',
    icon: 'shopping-bag-3-line',
    badgeEn: 'E-commerce',
    badgeZh: '电商大促',
    title: 'E-commerce Promo Kit',
    zhTitle: '电商卖货全案',
    descEn: 'From one product photo or store link to studio shots, detail pages, 30s films, and social posts.',
    descZh: '上传商品图或贴链接，一次产出棚拍主图、独立站详情页、30s 带货大片与社媒种草帖。',
    parts: ['Studio Shots', 'Detail Page', '30s Film', 'Social Posts'],
    zhParts: ['棚拍主图', '详情页', '30s 短片', '社媒种草帖'],
  },
  'ai-influencer': {
    index: '02',
    icon: 'slideshow-line',
    badgeEn: 'Creator UGC',
    badgeZh: '达人口播',
    title: 'AI Creator & UGC',
    zhTitle: 'AI 达人口播',
    descEn: 'Consistent virtual creator looks, natural voiceover hooks, and vertical 9:16 reels ready to post.',
    descZh: '定制专属出镜人设与自然口播配音，批量输出适配抖音与小红书的 9:16 竖屏带货短片。',
    parts: ['Persona Looks', 'Voiceover', '9:16 Video', 'Hook Captions'],
    zhParts: ['出镜形象', '口播配音', '竖屏带货片', '爆款字幕'],
  },
  'design-full-chain': {
    index: '03',
    icon: 'global-line',
    badgeEn: 'Product Launch',
    badgeZh: '新品发布',
    title: 'Product Launch Kit',
    zhTitle: '新品官网发布',
    descEn: 'Launch-ready landing page HTML, flagship key visuals, and reveal trailers aligned to your brand.',
    descZh: '品牌新品首发全套方案，涵盖可交互首发落地页、旗舰主视觉海报与发布会预热短片。',
    parts: ['Landing Page', 'Hero Visuals', 'Promo Film', 'Launch Deck'],
    zhParts: ['首发落地页', '品牌主视觉', '宣传短片', '社媒宣发'],
  },
  'motion-full-chain': {
    index: '04',
    icon: 'film-line',
    badgeEn: 'Brand Film',
    badgeZh: '品牌短片',
    title: 'Brand Story Film',
    zhTitle: '品牌动效短片',
    descEn: 'Editorial storyboard to 20s kinetic motion film with custom soundtrack and multi-ratio cutdowns.',
    descZh: '从创意分镜到 20s 品牌质感动效短片，自动配齐定制配乐与多平台画幅切片。',
    parts: ['Storyboard', '20s Film', 'Soundtrack', 'Cutdowns'],
    zhParts: ['分镜脚本', '20s 动效片', '定制配乐', '多平台切片'],
  },
  'gemini-4-neon': {
    index: '05',
    icon: 'code-s-slash-line',
    badgeEn: 'Code Motion',
    badgeZh: '交互动效',
    title: 'Interactive Code Motion',
    zhTitle: '交互代码动效',
    descEn: 'Real-time generative HTML motion graphics, high-res key frames, and seamless 15s loops.',
    descZh: '实时代码驱动的交互视觉与动态海报，支持导出高清关键帧与 15s 循环成片。',
    parts: ['Live HTML', 'Key Stills', '15s Loop'],
    zhParts: ['可交互代码', '高清帧', '循环成片'],
  },
};

const GAME_CARD_COPY: Partial<
  Record<
    ScenarioId,
    {
      title: string;
      zhTitle: string;
      parts: readonly string[];
      zhParts: readonly string[];
      covers: readonly string[];
      seedBrand: string;
      seedIdeaZh: string;
      seedIdeaEn: string;
    }
  >
> = {
  'design-full-chain': {
    title: 'Game Cover & Store Kit',
    zhTitle: '游戏封面与商店页全案',
    parts: ['Store Covers', 'Gameplay Shots', 'Promo Page', 'All Ratios'],
    zhParts: ['多比例封面', '实机商店图', '游戏落地页', '全商店尺寸'],
    covers: [
      gameMarketingArtwork.monolithCover,
      gameMarketingArtwork.emberfallPromo,
      gameMarketingArtwork.evensongShot,
    ],
    seedBrand: 'PALE MERIDIAN',
    seedIdeaZh: '游戏上线多比例商店封面（1024×500 / 1:1 / 3:4 / 462×174）、实机卖点商店截图与宣传试玩落地页',
    seedIdeaEn: 'Multi-ratio game store covers (1024×500, 1:1, 3:4, 462×174), feature gameplay screenshots, and launch page',
  },
  'motion-full-chain': {
    title: 'Game Promo Trailer',
    zhTitle: '游戏宣传预告短片',
    parts: ['3s Hook', '16:9 & 9:16', 'Soundtrack', 'Playable CTA'],
    zhParts: ['3 秒钩子', '横竖双版预告', '定制配乐', '试玩引导尾帧'],
    covers: [
      gameMarketingArtwork.kitefallStore,
      gameMarketingArtwork.vice86Shot,
      gameMarketingArtwork.emberfallPromo,
    ],
    seedBrand: 'KITEFALL',
    seedIdeaZh: '30 秒横竖双版游戏宣传预告片，含 3 秒动作钩子、实机混剪、游戏配乐与 TapTap / Steam 试玩尾帧',
    seedIdeaEn: '30s vertical & horizontal game promo trailer with 3-second action hook, rhythm cuts, BGM, and play-now CTA',
  },
  'black-friday': {
    title: 'In-Game Offers & Social',
    zhTitle: '游戏内促销与社媒包',
    parts: ['Offer Popups', 'Shop Icons', 'Social Thumbs', 'Event Banners'],
    zhParts: ['礼包弹窗', '商店图标', '社媒缩略图', '活动横幅'],
    covers: [
      gameMarketingArtwork.lootboxOffer,
      gameMarketingArtwork.voidrunnersSocial,
      gameMarketingArtwork.lanternfallShot,
    ],
    seedBrand: 'NEON DRIFT',
    seedIdeaZh: '游戏内促销素材全套：限时宝箱礼包弹窗、复活界面、商店图标与 X / YouTube / 小红书高点击社媒缩略图',
    seedIdeaEn: 'In-game offer bundle popups, revive prompts, shop icons, and thumbnail-ready social graphics',
  },
  'gemini-4-neon': {
    title: 'Playable Ads & Motion',
    zhTitle: '可玩试玩广告与动效',
    parts: ['15s Playable', 'MRAID End Card', '9:16 UA Clip'],
    zhParts: ['15s 交互试玩', 'MRAID 尾帧', '9:16 买量录屏'],
    covers: [
      gameMarketingArtwork.starfallShot,
      gameMarketingArtwork.voidrunnersSocial,
      gameMarketingArtwork.lootboxOffer,
    ],
    seedBrand: 'STARFALL MOBA',
    seedIdeaZh: '出海买量可玩试玩广告（Playable Ads）交互尾帧与 9:16 竖屏实机买量短片，适配 Meta / TikTok / AppLovin',
    seedIdeaEn: '15s interactive playable ad end card and 9:16 vertical UA capture built for Meta, TikTok, and AppLovin',
  },
};

export type ScenarioHubProps = {
  category: ScenarioCategory | null;
  active: boolean;
  onCategory(category: ScenarioCategory | null): void;
  onOpenScenario(id: ScenarioId, runId?: string): void;
  onExplore?: () => void;
  isMarketingRoute?: boolean;
  skillId?: string | null;
  onSkillChange?: (id: string | null) => void;
  onCreate?: (destination: StudioDestination, draft?: AssetDraft) => void;
  skillBriefs?: Map<string, SkillParameters>;
  hasProject?: boolean;
};

export function ScenarioHub({
  category,
  active,
  onCategory,
  onOpenScenario,
  onExplore: _onExplore,
  isMarketingRoute = false,
  skillId = null,
  onSkillChange,
  onCreate,
  skillBriefs,
  hasProject = false,
}: ScenarioHubProps) {
  const { t, locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith('zh');
  const hubScrollRef = useRef<HTMLElement>(null);
  const templatesSectionRef = useRef<HTMLElement>(null);
  const trackedActiveRef = useRef(false);
  useEffect(() => {
    if (active && !trackedActiveRef.current) {
      trackedActiveRef.current = true;
      reportAdsHubPageView(hasProject);
    } else if (!active) {
      trackedActiveRef.current = false;
    }
  }, [active, hasProject]);
  const [localSkillId, setLocalSkillId] = useState<string | null>(skillId);
  useEffect(() => {
    setLocalSkillId(skillId);
  }, [skillId]);
  const activeSkillId = isMarketingRoute ? skillId : localSkillId;
  const handleSkillSelect = useCallback(
    (nextId: string | null) => {
      setLocalSkillId(nextId);
      if (isMarketingRoute && onSkillChange) {
        onSkillChange(nextId);
      }
    },
    [isMarketingRoute, onSkillChange],
  );

  const marketingStudio = useMemo(
    () =>
      creativeStudios.find(
        (entry): entry is TechniqueStudio =>
          entry.surface === 'techniques' && entry.id === 'marketing',
      ),
    [],
  );
  const activeSkillStudio = useMemo(() => {
    if (!activeSkillId) return marketingStudio;
    return (
      creativeStudios.find(
        (entry): entry is TechniqueStudio =>
          entry.surface === 'techniques' && entry.techniques.some(id => id === activeSkillId),
      ) ?? undefined
    );
  }, [activeSkillId, marketingStudio]);

  const [verticalTrack, setVerticalTrack] = useState<AdsVerticalTrack>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('scene') === 'commerce') return 'commerce';
      if (params.get('scene') === 'game') return 'game';
    }
    if (category === 'campaign' || category === 'role') return 'commerce';
    return 'game';
  });
  const isPureGameTrack = verticalTrack === 'game';
  const isPureCommerceTrack = verticalTrack === 'commerce';

  const [scene, setScene] = useState<StudioSceneId>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('scene') === 'commerce') return 'all';
      if (params.get('scene') === 'game') return 'game';
    }
    if (category === 'campaign') return 'ecommerce';
    if (category === 'role') return 'social';
    return 'game';
  });

  const selectVerticalTrack = useCallback((next: AdsVerticalTrack) => {
    setVerticalTrack(next);
    setAgentVariantIdx(0);
    setScene(next === 'game' ? 'game' : 'all');
    if (carouselRailRef.current) {
      carouselRailRef.current.scrollLeft = 0;
    }
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (next === 'commerce') url.searchParams.set('scene', 'commerce');
        else url.searchParams.delete('scene');
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      } catch {
        // ignore history errors in sandboxed/test envs
      }
    }
    reportAdsClick('ads_hero', 'category_select', { filter: `track:${next}` });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onTrackEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ track?: AdsVerticalTrack }>).detail;
      if (detail?.track === 'game' || detail?.track === 'commerce') {
        selectVerticalTrack(detail.track);
        hubScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    window.addEventListener('openmotion:ads-track-change', onTrackEvent);
    return () => window.removeEventListener('openmotion:ads-track-change', onTrackEvent);
  }, [selectVerticalTrack]);
  const [heroUrl, setHeroUrl] = useState('');
  const [agentFollowUp, setAgentFollowUp] = useState('');
  const [agentVariantIdx, setAgentVariantIdx] = useState(0);
  const [kitsInView, setKitsInView] = useState(false);
  const [kitsHoveredId, setKitsHoveredId] = useState<ScenarioId | null>(null);
  const [kitSlideTick, setKitSlideTick] = useState(0);
  const [heroRecreateTarget, setHeroRecreateTarget] = useState<CuratedAdTemplate | null>(null);
  const carouselRailRef = useRef<HTMLDivElement>(null);
  const carouselPausedRef = useRef(false);
  const carouselManualUntilRef = useRef(0);
  const bentoSectionRef = useRef<HTMLElement>(null);
  const bentoStickyRef = useRef<HTMLDivElement>(null);
  const bentoProgrammaticScrollUntilRef = useRef(0);
  const kitsSectionRef = useRef<HTMLElement>(null);

  const templateById = useMemo(
    () =>
      new Map<string, CuratedAdTemplate>(
        [
          ...gameMarketingTemplates,
          ...flagshipSuiteTemplates,
          ...curatedConversionTemplates,
          ...curatedAdTemplatesExtra,
          ...curatedAdTemplates,
        ].map(item => [item.id, item] as const),
      ),
    [],
  );

  // Interactive Framer-style S-Tier Agent Bento (1-to-1 Synced In-Place Tab Switcher)
  const agentShowcaseVariants = useMemo(() => {
    const pic = (id: string, fallback: string) => templateById.get(id)?.poster ?? fallback;
    type BentoCardOverlay =
      | { kind: 'video'; duration: string }
      | { kind: 'offer'; badgeZh: string; badgeEn: string; price: string; origPrice: string; ctaZh: string; ctaEn: string }
      | { kind: 'feature'; badgeZh: string; badgeEn: string };
    type BentoCard = {
      img: string;
      labelZh: string;
      labelEn: string;
      shape?: 'wide' | 'portrait';
      overlay?: BentoCardOverlay;
    };
    const gameVariants: Array<{
      id: string;
      indexLabel: string;
      scenarioId: ScenarioId;
      isGame: boolean;
      chipZh: string;
      chipEn: string;
      tagZh: string;
      tagEn: string;
      stageTitleZh: string;
      stageTitleEn: string;
      stageDescZh: string;
      stageDescEn: string;
      promptZh: string;
      promptEn: string;
      replyZh: string;
      replyEn: string;
      cards: BentoCard[];
    }> = [
      {
        id: 'game-store-covers',
        indexLabel: '01',
        scenarioId: 'design-full-chain' as ScenarioId,
        isGame: true,
        chipZh: '游戏封面与社媒',
        chipEn: 'Covers & Social',
        tagZh: '游戏封面 + 社交媒体图片',
        tagEn: 'Game Covers + Social',
        stageTitleZh: '直连游戏工作室，一张主视觉延展全渠道封面',
        stageTitleEn: 'Sync from Game Studio across store covers & social feeds',
        stageDescZh: '直接读取游戏画面与世界观设定，自动预留标题与 UI 安全区，一次产出商店封面、活动横幅与社交媒体高点击首图。',
        stageDescEn: 'Pull directly from OpenGame with clean title safe zones across store covers, event banners, and social thumbnails.',
        promptZh: '给我的 PALE MERIDIAN 生成全套游戏封面与社交媒体图片：雪谷黄金巨构与红围巾骑士，同步延展活动横幅、商店图标与社媒首图。',
        promptEn: 'Generate unified game covers and social graphics for PALE MERIDIAN across store banners, icons, and social feeds.',
        replyZh: '已按统一暗黑史诗世界观输出封面与社媒套组：商店主封面、16:9 活动横幅与高点击社交媒体图片，点击任意卡片可直进工作台替换游戏。',
        replyEn: 'Prepared unified game covers, event banners, and social graphics aligned to one world.',
        cards: [
          { img: gameMarketingArtwork.meridianBanner, labelZh: '活动横幅 · 16:9', labelEn: 'Event Banner · 16:9', shape: 'wide' },
          { img: gameMarketingArtwork.monolithCover, labelZh: '游戏封面 · 商店主图', labelEn: 'Store Cover', shape: 'wide' },
          { img: gameMarketingArtwork.meridianSocial, labelZh: '社交媒体首图', labelEn: 'Social Graphic', shape: 'wide' },
        ],
      },
      {
        id: 'game-store-shots',
        indexLabel: '02',
        scenarioId: 'design-full-chain' as ScenarioId,
        isGame: true,
        chipZh: '商店截图包装',
        chipEn: 'Store Screenshots',
        tagZh: '商店截图 + 核心玩法卖点',
        tagEn: 'Store Shots + Gameplay',
        stageTitleZh: '把原始实机画面，一键包装成高转化商店截图',
        stageTitleEn: 'Turn raw gameplay captures into store-ready feature slides',
        stageDescZh: '保留真实玩法画面的同时强化光影层次与可读卖点标题，让玩家在商店滑动 2 秒内一眼看懂核心爽点。',
        stageDescEn: 'Enhance lighting and frame crisp feature callouts so players grasp your gameplay loop in two seconds.',
        promptZh: '把 EMBERFALL 的暗黑 Boss 战实机画面包装成 TapTap / Steam 商店截图套组，同步输出中英双语版。',
        promptEn: 'Package EMBERFALL boss combat gameplay into bilingual storefront feature screenshots.',
        replyZh: '已生成 3 组商店截图：战斗实机卖点卡、商店详情首图与世界观探索截图，支持一键切换 EN / JP / KR 本地化。',
        replyEn: 'Built three store screenshot directions with legible headlines and bilingual localization presets.',
        cards: [
          {
            img: gameMarketingArtwork.emberfallCombat,
            labelZh: '核心战斗 · 弹反 Boss 战',
            labelEn: 'Boss Combat Feature',
            shape: 'wide',
            overlay: { kind: 'feature', badgeZh: '核心玩法卖点', badgeEn: 'Core Combat' },
          },
          {
            img: gameMarketingArtwork.emberfallPromo,
            labelZh: '商店详情首图',
            labelEn: 'Store Hero Shot',
            shape: 'wide',
          },
          {
            img: gameMarketingArtwork.emberfallWorld,
            labelZh: '开放世界探索卖点',
            labelEn: 'World Exploration',
            shape: 'wide',
            overlay: { kind: 'feature', badgeZh: '无缝暗黑世界', badgeEn: 'Open World' },
          },
        ],
      },
      {
        id: 'game-ua-trailers',
        indexLabel: '03',
        scenarioId: 'motion-full-chain' as ScenarioId,
        isGame: true,
        chipZh: '宣传视频与优惠',
        chipEn: 'Videos & Offers',
        tagZh: '宣传视频 + 游戏内优惠',
        tagEn: 'Promo Videos + Offers',
        stageTitleZh: '从高能宣传视频到游戏内优惠弹窗，一站配齐',
        stageTitleEn: 'Promo videos, playable clips & in-game offers in one pass',
        stageDescZh: '面向投放买量与游戏内商业化，一次产出横竖双版宣传视频，以及带价格促销与 UI 安全区的礼包弹窗、复活弹窗。',
        stageDescEn: 'Ship horizontal & vertical promo videos alongside priced bundle popups, revive screens, and shop icons.',
        promptZh: '为 KITEFALL 生成 30s 横竖版宣传视频，并配齐底部留空 UI 的 3:4 首充礼包弹窗与游戏内优惠套图。',
        promptEn: 'Direct a 30s promo video for KITEFALL and matching 3:4 priced bundle popups for in-game monetization offers.',
        replyZh: '已配齐视频与促销套组：30s 浮空岛宣传视频、15s 高能买量短片与含价格优惠 UI 的 3:4 礼包弹窗。',
        replyEn: 'Ready to launch: 30s promo trailer, 15s action clip, and 3:4 priced in-game offer popup.',
        cards: [
          {
            img: gameMarketingArtwork.kitefallStore,
            labelZh: '宣传视频 · 30s 预告',
            labelEn: '30s Promo Video',
            shape: 'wide',
            overlay: { kind: 'video', duration: '00:30' },
          },
          {
            img: gameMarketingArtwork.kitefallReel,
            labelZh: '15s 买量短片',
            labelEn: '15s Ad Clip',
            shape: 'wide',
            overlay: { kind: 'video', duration: '00:15' },
          },
          {
            img: gameMarketingArtwork.kitefallOffer,
            labelZh: '游戏内优惠 · 3:4',
            labelEn: 'In-Game Offer · 3:4',
            shape: 'portrait',
            overlay: {
              kind: 'offer',
              badgeZh: '首充特惠 · 300% 返利',
              badgeEn: 'Starter Pack · 300% Value',
              price: '¥6',
              origPrice: '¥30',
              ctaZh: '立即抢购',
              ctaEn: 'Claim Now',
            },
          },
        ],
      },
    ];

    if (isPureGameTrack) {
      return gameVariants;
    }

    const commerceVariants: typeof gameVariants = [
      {
        id: 'skincare-campaign',
        indexLabel: '01',
        scenarioId: 'black-friday' as ScenarioId,
        isGame: false,
        chipZh: '美妆个护全案',
        chipEn: 'Beauty Campaign',
        tagZh: '主视觉 + 独立站 + 短片',
        tagEn: 'Hero + Landing + Film',
        stageTitleZh: '同一品牌光影，一次出齐整套大牌物料',
        stageTitleEn: 'One luxury lighting language across every format',
        stageDescZh: '输入商品图或官网链接，自动保持统一瓶身材质与暖石光影，同步延展主图、独立站首屏与商业短片。',
        stageDescEn: 'Keep one cohesive lighting and packaging DNA from hero still to DTC landing page and film.',
        promptZh: '帮我的 SOLIS 护肤套装出 1 套统一暖石光影的主视觉、独立站首屏与晨间商业短片。',
        promptEn: 'Generate a cohesive sunlit travertine campaign for SOLIS: hero set, DTC landing page, and morning film.',
        replyZh: '已按统一暖米石材光影输出整套 SOLIS 物料：买赠主视觉、16:9 官网首屏与晨间仪式短片，点击任意卡片可换图精修。',
        replyEn: 'Generated the unified SOLIS suite: hero bundle still, 16:9 DTC hero page, and morning ritual brand film.',
        cards: [
          { img: pic('conv-offer-skincare', curatedAdArtwork.ambrePerfumeImg), labelZh: '暖石主视觉', labelEn: 'Hero Still' },
          { img: pic('suite-solis-page', curatedAdArtwork.atelierGiftImg), labelZh: '16:9 官网首屏', labelEn: 'DTC Hero Page' },
          { img: pic('suite-solis-film', curatedAdArtwork.ambrePerfumeImg), labelZh: '晨间商业短片', labelEn: 'Brand Film' },
        ],
      },
      {
        id: 'hardware-flagship',
        indexLabel: '02',
        scenarioId: 'design-full-chain' as ScenarioId,
        isGame: false,
        chipZh: '3C 旗舰首发',
        chipEn: 'Flagship Hardware',
        tagZh: '工业微距 + 发布会官网',
        tagEn: 'CNC Macro + Launch Site',
        stageTitleZh: 'Apple 级工业设计摄影与深色旗舰官网',
        stageTitleEn: 'Industrial macro photography & obsidian launch sites',
        stageDescZh: '告别廉价白底贴字图——用 CNC 金属轮廓光、极细参数引线与深色发布会网页，撑起旗舰硬件高客单。',
        stageDescEn: 'Replace generic cutouts with rim-lit CNC macro photography, crisp technical callouts, and dark launch pages.',
        promptZh: '给我的 AURA PRO 降噪耳机出 1 套深色工业风的 CNC 结构特写、桌搭电影帧与首发官网首屏。',
        promptEn: 'Build an obsidian industrial launch kit for AURA PRO: CNC macro, desk film frame, and launch website.',
        replyZh: '已输出 AURA PRO 深色工业首发套件：CNC 铝材结构微距、暗调桌搭电影帧与 16:9 发布会官网，全套参数支持实时改字。',
        replyEn: 'Prepared the AURA PRO dark launch kit: CNC aluminum macro, twilight desk commercial still, and flagship webpage.',
        cards: [
          { img: pic('suite-aura-detail', curatedAdArtwork.lumenAudioImg), labelZh: 'CNC 铝材微距', labelEn: 'CNC Macro' },
          { img: pic('suite-aura-page', curatedAdArtwork.lumenAudioImg), labelZh: '深色首发官网', labelEn: 'Launch Website' },
          { img: pic('suite-aura-film', curatedAdArtwork.lumenAudioImg), labelZh: '旗舰宣传短片', labelEn: 'Hero Film' },
        ],
      },
      {
        id: 'lifestyle-editorial',
        indexLabel: '03',
        scenarioId: 'motion-full-chain' as ScenarioId,
        isGame: false,
        chipZh: '新消费与轻奢',
        chipEn: 'Editorial Lifestyle',
        tagZh: '生活方式 + 品牌大片',
        tagEn: 'Lifestyle + Campaign',
        stageTitleZh: '高质感生活方式种草与杂志级品牌大片',
        stageTitleEn: 'Kinfolk-grade lifestyle seeding & editorial campaigns',
        stageDescZh: '用真实自然光影、建筑感构图与克制留白讲品牌故事，在信息流里一眼拉开与白牌投流图的审美代差。',
        stageDescEn: 'Stand out in social feeds with authentic daylight photography, sculptural framing, and quiet editorial craft.',
        promptZh: '给我的 BIOME 益生菌与轻奢生活方式品牌出 1 套北欧极简静物、独立站与晨间仪式短片。',
        promptEn: 'Create a Scandinavian editorial lifestyle set: clinical apothecary detail, Nordic store page, and morning film.',
        replyZh: '已配齐高审美品牌种草套组：北欧极简静物特写、象牙白独立站首屏与晨间仪式短片，点击即可换上你的产品。',
        replyEn: 'Ready to customize: Scandinavian apothecary still, ivory DTC storefront, and sunlit morning ritual film.',
        cards: [
          { img: pic('suite-biome-detail', curatedAdArtwork.kazeTeaImg), labelZh: '北欧极简静物', labelEn: 'Apothecary Still' },
          { img: pic('suite-biome-page', curatedAdArtwork.kazeTeaImg), labelZh: '象牙白独立站', labelEn: 'Nordic Store' },
          { img: pic('suite-biome-film', curatedAdArtwork.kazeTeaImg), labelZh: '晨间仪式短片', labelEn: 'Morning Film' },
        ],
      },
    ];

    if (isPureCommerceTrack) {
      return commerceVariants;
    }

    return [
      ...commerceVariants,
      {
        id: 'game-launch',
        indexLabel: '04',
        scenarioId: 'design-full-chain' as ScenarioId,
        isGame: true,
        chipZh: '游戏上线宣发',
        chipEn: 'Game Marketing',
        tagZh: '商店封面 + 预告 + 礼包',
        tagEn: 'Cover + Shots + Trailer',
        stageTitleZh: '从可玩到可推广，一张画面出齐游戏全商店素材',
        stageTitleEn: 'From playable to promotable — all store specs in one pass',
        stageDescZh: '适配 OpenGame 与独立游戏上线，一次生成 1024×500/1:1/462×174 商店封面、实机卖点截图、横竖版预告片与游戏内促销礼包。',
        stageDescEn: 'Built for OpenGame and indie launches: multi-ratio store covers, gameplay screenshots, trailers, and in-game offer art.',
        promptZh: '给我的 PALE MERIDIAN 出 1 套统一世界观的商店多比例封面、实机商店截图、预告片与游戏内促销礼包。',
        promptEn: 'Create a unified game launch kit for PALE MERIDIAN: multi-ratio store covers, gameplay shots, trailer, and in-game offers.',
        replyZh: '已按统一暗黑史诗世界观配齐游戏宣发套组：全商店比例封面、实机卖点截图与 30s 预告短片，支持直接发往 TapTap / Steam。',
        replyEn: 'Ready to ship: all-ratio store covers, callout gameplay screenshots, and 30s trailer frames aligned to one game world.',
        cards: [
          { img: gameMarketingArtwork.monolithCover, labelZh: '1024×500 商店封面', labelEn: 'Store Cover' },
          { img: gameMarketingArtwork.emberfallPromo, labelZh: '实机卖点截图', labelEn: 'Store Shots' },
          { img: gameMarketingArtwork.kitefallStore, labelZh: '30s 游戏预告片', labelEn: 'Game Trailer' },
        ],
      },
    ];
  }, [isPureCommerceTrack, isPureGameTrack, templateById]);
  const activeAgentVariant = agentShowcaseVariants[agentVariantIdx] ?? agentShowcaseVariants[0];

  // Multi-frame auto-cycling S-tier deliverable covers for Section 01 Campaign Kits
  const kitCarouselCovers = useMemo<Partial<Record<ScenarioId, readonly string[]>>>(() => {
    const pic = (id: string, fallback: string) => templateById.get(id)?.poster ?? fallback;
    return {
      'black-friday': [
        pic('conv-offer-skincare', curatedAdArtwork.northlineBagImg),
        pic('curated-northline-bag', curatedAdArtwork.northlineBagImg),
        pic('curated-noir-gift', curatedAdArtwork.atelierGiftImg),
      ],
      'ai-influencer': [
        pic('trend-mirror-lip-ugc', curatedAdArtwork.miaPodcastImg),
        pic('trend-gym-bottle-ugc', curatedAdArtwork.solaUgcImg),
        pic('trend-desk-pov-reel', curatedAdArtwork.miaPodcastImg),
      ],
      'design-full-chain': [
        pic('suite-aura-page', curatedAdArtwork.lumenAudioImg),
        pic('suite-biome-page', curatedAdArtwork.kazeTeaImg),
        pic('suite-solis-page', curatedAdArtwork.atelierGiftImg),
      ],
      'motion-full-chain': [
        pic('suite-aura-film', curatedAdArtwork.lumenAudioImg),
        pic('suite-solis-film', curatedAdArtwork.ambrePerfumeImg),
        pic('trend-glacier-sneaker', curatedAdArtwork.kineticSneakerImg),
      ],
    };
  }, [templateById]);

  // Curated seamless infinite Hero Carousel — adapts cleanly to pure Game, pure Commerce, or Orthogonal view
  const heroShowcaseStrip = useMemo<{ template: CuratedAdTemplate; wide?: boolean }[]>(() => {
    if (isPureGameTrack) {
      const gamePicks: { template: CuratedAdTemplate | undefined; wide?: boolean }[] = [
        { template: templateById.get('game-tpl-cover-monolith'), wide: true },
        { template: templateById.get('game-tpl-social-voidrunners'), wide: true },
        { template: templateById.get('game-tpl-shot-starfall'), wide: true },
        { template: templateById.get('game-tpl-shot-evensong'), wide: true },
        { template: templateById.get('game-tpl-trailer-kitefall'), wide: true },
        { template: templateById.get('game-tpl-store-emberfall'), wide: true },
      ];
      return gamePicks.filter((entry): entry is { template: CuratedAdTemplate; wide?: boolean } => Boolean(entry.template));
    }

    if (isPureCommerceTrack) {
      const commercePicks: { template: CuratedAdTemplate | undefined; wide?: boolean }[] = [
        { template: templateById.get('conv-offer-skincare') },
        { template: templateById.get('curated-ambre-perfume') },
        { template: templateById.get('suite-aura-film'), wide: true },
        { template: templateById.get('trend-chrome-earbuds') },
        { template: templateById.get('suite-solis-page'), wide: true },
        { template: templateById.get('curated-northline-bag') },
        { template: templateById.get('trend-glazed-serum') },
        { template: templateById.get('suite-biome-page'), wide: true },
        { template: templateById.get('trend-glacier-sneaker') },
      ];
      return commercePicks.filter((entry): entry is { template: CuratedAdTemplate; wide?: boolean } => Boolean(entry.template));
    }

    const mixedPicks: { template: CuratedAdTemplate | undefined; wide?: boolean }[] = [
      { template: templateById.get('conv-offer-skincare') },
      { template: templateById.get('game-tpl-cover-monolith'), wide: true },
      { template: templateById.get('curated-ambre-perfume') },
      { template: templateById.get('suite-aura-film'), wide: true },
      { template: templateById.get('trend-chrome-earbuds') },
      { template: templateById.get('game-tpl-store-emberfall'), wide: true },
      { template: templateById.get('suite-solis-page'), wide: true },
      { template: templateById.get('curated-northline-bag') },
      { template: templateById.get('game-tpl-trailer-kitefall'), wide: true },
      { template: templateById.get('trend-glazed-serum') },
      { template: templateById.get('suite-biome-page'), wide: true },
      { template: templateById.get('trend-glacier-sneaker') },
    ];
    return mixedPicks.filter((entry): entry is { template: CuratedAdTemplate; wide?: boolean } => Boolean(entry.template));
  }, [isPureCommerceTrack, isPureGameTrack, templateById]);

  // Silky seamless rAF auto-carousel (pauses on hover/focus/modal/reduced-motion; supports trackpad & arrows)
  useEffect(() => {
    const rail = carouselRailRef.current;
    if (!rail || !active || heroRecreateTarget) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let carry = 0;
    const speedPxPerSec = 38;

    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - lastTs));
      lastTs = now;
      const half = rail.scrollWidth / 2;
      if (half > 0) {
        if (!carouselPausedRef.current && !document.hidden && now > carouselManualUntilRef.current) {
          carry += (speedPxPerSec * dt) / 1000;
          const whole = Math.floor(carry);
          if (whole >= 1) {
            carry -= whole;
            rail.scrollLeft += whole;
          }
        }
        if (rail.scrollLeft >= half) {
          rail.scrollLeft -= half;
        } else if (rail.scrollLeft < 0) {
          rail.scrollLeft += half;
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [active, heroRecreateTarget]);

  // Scroll-linked module observers: auto-enable kit thumbnails when visible
  useEffect(() => {
    const rootEl = hubScrollRef.current;
    if (!rootEl || typeof IntersectionObserver === 'undefined') return;

    const sectionObserver = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.target === kitsSectionRef.current) setKitsInView(entry.isIntersecting);
        }
      },
      { root: rootEl, threshold: 0.12 },
    );
    if (kitsSectionRef.current) sectionObserver.observe(kitsSectionRef.current);

    return () => {
      sectionObserver.disconnect();
    };
  }, []);

  // Scroll-driven sticky Agent Bento: scrolling down/up through the bento track switches stages 1-to-1
  useEffect(() => {
    const rootEl = hubScrollRef.current;
    if (!rootEl || !active) return;

    let rafId = 0;
    const syncBentoFromScroll = () => {
      rafId = 0;
      if (performance.now() < bentoProgrammaticScrollUntilRef.current) return;
      const trackEl = bentoSectionRef.current;
      const stickyEl = bentoStickyRef.current;
      const count = agentShowcaseVariants.length;
      if (!trackEl || !stickyEl || count <= 1) return;
      const maxTravel = trackEl.offsetHeight - stickyEl.offsetHeight;
      if (maxTravel < 80) return;
      const rootRect = rootEl.getBoundingClientRect();
      const trackRect = trackEl.getBoundingClientRect();
      const stickyTop = Number.parseFloat(window.getComputedStyle(stickyEl).top) || 0;
      const scrolled = rootRect.top + stickyTop - trackRect.top;
      const progress = Math.max(0, Math.min(1, scrolled / maxTravel));
      const nextIdx = Math.min(count - 1, Math.floor(progress * count));
      setAgentVariantIdx(prev => (prev === nextIdx ? prev : nextIdx));
    };

    const scheduleSync = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncBentoFromScroll);
    };

    rootEl.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });
    scheduleSync();

    return () => {
      rootEl.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [active, agentShowcaseVariants.length]);

  const selectAgentVariant = useCallback(
    (idx: number) => {
      setAgentVariantIdx(idx);
      const rootEl = hubScrollRef.current;
      const trackEl = bentoSectionRef.current;
      const stickyEl = bentoStickyRef.current;
      const count = agentShowcaseVariants.length;
      if (!rootEl || !trackEl || !stickyEl || count <= 1) return;
      const maxTravel = trackEl.offsetHeight - stickyEl.offsetHeight;
      if (maxTravel < 80) return;
      const rootRect = rootEl.getBoundingClientRect();
      const trackRect = trackEl.getBoundingClientRect();
      const stickyTop = Number.parseFloat(window.getComputedStyle(stickyEl).top) || 0;
      const trackStartScrollTop = rootEl.scrollTop + (trackRect.top - rootRect.top) - stickyTop;
      const targetProgress = (idx + 0.5) / count;
      const targetTop = Math.max(0, trackStartScrollTop + targetProgress * maxTravel);
      bentoProgrammaticScrollUntilRef.current = performance.now() + 550;
      rootEl.scrollTo({ top: targetTop, behavior: 'smooth' });
    },
    [agentShowcaseVariants.length],
  );

  // Auto-rotate Section 01 Campaign Kit thumbnails while scrolled into view
  useEffect(() => {
    if (!active || !kitsInView || heroRecreateTarget) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setKitSlideTick(prev => prev + 1);
    }, 3600);
    return () => window.clearInterval(id);
  }, [active, heroRecreateTarget, kitsInView]);

  const nudgeCarousel = (direction: -1 | 1) => {
    const rail = carouselRailRef.current;
    if (!rail) return;
    const half = rail.scrollWidth / 2;
    carouselManualUntilRef.current = performance.now() + 700;
    if (direction < 0 && rail.scrollLeft < 420 && half > 0) {
      rail.scrollLeft += half;
    } else if (direction > 0 && half > 0 && rail.scrollLeft > half - 420) {
      rail.scrollLeft -= half;
    }
    rail.scrollBy({ left: direction * 394, behavior: 'smooth' });
  };

  useEffect(() => {
    if (category === 'campaign') setScene('ecommerce');
    else if (category === 'role') setScene('social');
    else if (category === null) setScene('all');
  }, [category]);

  const effectiveKitScene: StudioSceneId = isPureGameTrack
    ? 'game'
    : isPureCommerceTrack && scene === 'game'
      ? 'all'
      : scene;

  const visibleKitScenes = useMemo(
    () =>
      isPureCommerceTrack
        ? studioScenes.filter(item => item.id !== 'game')
        : studioScenes,
    [isPureCommerceTrack],
  );

  const filteredScenarios = useMemo(() => {
    const list = studiosForScene(effectiveKitScene);
    if (effectiveKitScene === 'game') {
      const gameOrder: readonly ScenarioId[] = [
        'design-full-chain',
        'motion-full-chain',
        'black-friday',
        'gemini-4-neon',
      ];
      const rank = new Map(gameOrder.map((id, idx) => [id, idx]));
      return [...list].sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
    }
    // Symmetrical 4-column flagship commercial row; Code Motion stays accessible via header button.
    return effectiveKitScene === 'all' ? list.filter(item => item.id !== 'gemini-4-neon') : list;
  }, [effectiveKitScene]);

  const launchScenarioOrCreate = (scenarioId: ScenarioId) => {
    onOpenScenario(scenarioId);
  };

  const handleHeroStart = (overrideBrief?: string) => {
    const trimmed = (overrideBrief ?? heroUrl).trim();
    const isUrl = /(https?:\/\/|www\.)/i.test(trimmed);
    const isGameIntent =
      isPureGameTrack ||
      /(steam|taptap|itch\.io|opengame|game|playable|trailer|游戏|试玩|预告片|商店封面|礼包)/i.test(trimmed);
    const targetId: ScenarioId = isGameIntent
      ? /(trailer|video|预告|短片|买量)/i.test(trimmed)
        ? 'motion-full-chain'
        : 'design-full-chain'
      : trimmed && isUrl && !/(shop|amazon|taobao|tmall|product|item|dp\/)/i.test(trimmed)
        ? 'design-full-chain'
        : 'black-friday';

    if (trimmed || isGameIntent) {
      const urlMatch = trimmed.match(/https?:\/\/\S+|www\.\S+/i);
      const urlPart = urlMatch ? urlMatch[0] : undefined;
      const ideaPart = urlPart ? trimmed.replace(urlPart, '').replace(/^[\s·—-]+/, '').trim() : trimmed;
      setAdsStudioSeed({
        targetScenarioId: targetId,
        url: urlPart,
        idea: ideaPart || undefined,
        isGameSeed: isGameIntent,
        sizePack: isGameIntent ? 'multi-store' : undefined,
        sourceTemplateTitle: isGameIntent
          ? isZh
            ? '宣发工作室 · 游戏宣发'
            : 'Ads Studio Game Marketing Start'
          : isZh
            ? '宣发工作室 · 快速生成'
            : 'Ads Studio Quick Start',
        sourceTemplatePoster: isGameIntent
          ? gameMarketingArtwork.monolithCover
          : curatedAdArtwork.ambrePerfumeImg,
      });
    }
    reportAdsClick('ads_hero', 'try_prompt', {
      sceneId: targetId,
      promptEdited: Boolean(trimmed),
    });
    launchScenarioOrCreate(targetId);
  };

  const handleHeroCreateSingle = (payload: RecreateSinglePayload) => {
    const basePrompt = isZh ? payload.template.promptZh : payload.template.promptEn;
    const sizePackLine =
      payload.sizePack === 'multi-store'
        ? isZh
          ? '多尺寸套餐：全套 5 规格（礼包弹窗 3:4 底部中央留空 UI / 复活弹窗 3:4 中央留空 UI / 结算界面 9:16 上半部分留空统计 / 商店图标 1:1 纯色易抠背景 / 活动横幅 16:9 一侧留空文案）'
          : 'Size pack: All 5 game specs (Bundle Popup 3:4, Revive Popup 3:4, Result Screen 9:16, Shop Icon 1:1 solid bg, Event Banner 16:9)'
        : payload.sizePack === 'multi-channel'
          ? isZh
            ? '多尺寸套餐：全渠道 3 尺寸（官网横幅 16:9 / 种草主图 3:4 / 竖屏投流 9:16）'
            : 'Size pack: All 3 channel sizes (Web Hero 16:9, Social Feed 3:4, Vertical Reel 9:16)'
          : payload.specSummary
            ? isZh
              ? `输出规格：${payload.specSummary}`
              : `Output spec: ${payload.specSummary}`
            : '';
    const customLines = [
      isZh ? `品牌 / 商品：${payload.brand}` : `Brand / Product: ${payload.brand}`,
      payload.sellingPoint ? (isZh ? `核心卖点：${payload.sellingPoint}` : `Selling point: ${payload.sellingPoint}`) : '',
      payload.priceTag ? (isZh ? `价格/优惠标：${payload.priceTag}` : `Offer badge: ${payload.priceTag}`) : '',
      isZh ? `输出比例：${payload.aspect}` : `Aspect ratio: ${payload.aspect}`,
      sizePackLine,
      basePrompt,
    ].filter(Boolean).join('\n');
    setHeroRecreateTarget(null);
    if (onCreate) {
      const modality = payload.template.createModality === 'video' ? 'video' : 'image';
      const references = payload.uploadedReference ? [payload.uploadedReference] : [];
      onCreate(
        mediaEditorDestination(modality === 'video' ? 'text-to-video' : 'text-to-image'),
        {
          modality,
          prompt: customLines,
          shotPreferences: { aspect: payload.aspect },
          references,
        },
      );
      return;
    }
    if (payload.template.skillId) {
      handleSkillSelect(payload.template.skillId);
    }
  };

  const handleHeroUpgradeToKit = (scenarioId: ScenarioId, payload: RecreateSinglePayload) => {
    setAdsStudioSeed({
      targetScenarioId: scenarioId,
      brand: payload.brand,
      idea: payload.sellingPoint,
      salePrice: payload.priceTag || undefined,
      aspect: payload.aspect,
      sizePack: payload.sizePack,
      isGameSeed: payload.template.id.startsWith('game-tpl-'),
      sourceTemplateId: payload.template.id,
      sourceTemplateTitle: isZh ? payload.template.titleZh : payload.template.titleEn,
      sourceTemplatePoster: payload.template.poster,
      customProductPreview: payload.customProductPreview,
      uploadedReference: payload.uploadedReference,
    });
    setHeroRecreateTarget(null);
    onOpenScenario(scenarioId);
  };

  const openAgentVariant = (variant: (typeof agentShowcaseVariants)[number]) => {
    if (variant.isGame) {
      setAdsStudioSeed({
        targetScenarioId: variant.scenarioId,
        brand: 'PALE MERIDIAN',
        idea: isZh ? variant.promptZh : variant.promptEn,
        isGameSeed: true,
        sizePack: 'multi-store',
        sourceTemplateTitle: isZh ? variant.chipZh : variant.chipEn,
        sourceTemplatePoster: variant.cards[0]?.img ?? gameMarketingArtwork.monolithCover,
      });
    }
    launchScenarioOrCreate(variant.scenarioId);
  };

  return (
    <div className="om-ads-hub-shell" data-skill-detail-open={Boolean(activeSkillId) || undefined}>
      <main
        ref={hubScrollRef}
        className="om-explore om-ads-framer-hub"
        data-scenario-hub=""
        data-category={category ?? 'all'}
        data-active={active ? 'true' : 'false'}
        aria-label="Ads Studio"
      >
        {/* HERO — Framer-Inspired Editorial Stack + Edge-to-Edge Showcase Strip + Floating 3-Zone Bar */}
        <header className="om-fr-hero" data-track={verticalTrack}>
          <div className="om-fr-container om-fr-hero-head">
            <h1 className="om-fr-hero-title">
              {isPureGameTrack ? (
                isZh ? (
                  <>
                    <span>探索、生成并发布</span>
                    <span>你的整套游戏宣发物料</span>
                  </>
                ) : (
                  <>
                    <span>Explore, generate, and launch</span>
                    <span>full-stack game marketing</span>
                  </>
                )
              ) : isZh ? (
                <>
                  <span>探索、生成并精修</span>
                  <span>你的整套广告投放物料</span>
                </>
              ) : (
                <>
                  <span>Explore, generate, and refine</span>
                  <span>full-stack ad campaigns</span>
                </>
              )}
            </h1>

            <div className="om-fr-hero-actions">
              <Button
                type="button"
                size="md"
                variant="primary"
                className="om-fr-primary-cta"
                icon={<RemixIcon name="sparkling-line" size={14} />}
                onClick={() => {
                  if (isPureGameTrack) {
                    setAdsStudioSeed({
                      targetScenarioId: 'design-full-chain',
                      brand: 'PALE MERIDIAN',
                      isGameSeed: true,
                      sizePack: 'multi-store',
                      sourceTemplateTitle: isZh ? 'OpenGame 游戏宣发工作台' : 'OpenGame Launch Workbench',
                      sourceTemplatePoster: gameMarketingArtwork.monolithCover,
                    });
                    reportAdsClick('ads_hero', 'start_use', { sceneId: 'design-full-chain' });
                    launchScenarioOrCreate('design-full-chain');
                    return;
                  }
                  reportAdsClick('ads_hero', 'start_use', { sceneId: 'black-friday' });
                  launchScenarioOrCreate('black-friday');
                }}
              >
                {isPureGameTrack
                  ? isZh
                    ? '开始生成全套'
                    : 'Build launch kit'
                  : isZh
                    ? '开始生成全套'
                    : 'Get started free'}
              </Button>
            </div>
          </div>

          {/* Seamless Infinite Carousel Strip (Hover-to-Pause · Trackpad Swipe · Prev/Next Arrows · Click to Recreate) */}
          <div
            className="om-fr-showcase-stage"
            onMouseEnter={() => { carouselPausedRef.current = true; }}
            onMouseLeave={() => { carouselPausedRef.current = false; }}
          >
            <div
              ref={carouselRailRef}
              className="om-fr-showcase-rail"
              role="region"
              aria-label={isZh ? '精选广告作品轮播' : 'Featured ad carousel'}
            >
              {[0, 1].map(loopCopy => (
                <div
                  key={loopCopy}
                  className="om-fr-showcase-group"
                  aria-hidden={loopCopy === 1 || undefined}
                >
                  {heroShowcaseStrip.map(({ template, wide }, stripIdx) => (
                    <Button
                      key={`${loopCopy}:${template.id}`}
                      variant="plain"
                      type="button"
                      tabIndex={loopCopy === 1 ? -1 : 0}
                      className={wide ? 'om-fr-showcase-card om-fr-showcase-card--wide' : 'om-fr-showcase-card'}
                      onClick={() => {
                        reportAdsClick('ads_hero', 'open_template', {
                          templateId: template.id,
                          position: stripIdx,
                          modality: template.createModality === 'video' ? 'video' : 'image',
                        });
                        const placement = GAME_TEMPLATE_PLACEMENT_BY_ID.get(template.id);
                        const isGame = template.id.startsWith('game-tpl-') || Boolean(placement);
                        if (!isGame && !template.scenarioId) {
                          setHeroRecreateTarget(template);
                          return;
                        }
                        const targetScenarioId: ScenarioId = isGame
                          ? 'design-full-chain'
                          : (template.scenarioId ?? 'design-full-chain');
                        const slotMap: Record<string, { slot: GameDeliverySlotId; specId: string }> = {
                          cover: { slot: 'cover', specId: 'event-banner' },
                          social: { slot: 'social', specId: 'shop-icon' },
                          store: { slot: 'store-shots', specId: 'event-banner' },
                          video: { slot: 'promo-video', specId: 'result-screen' },
                          offer: { slot: 'in-game-offers', specId: 'bundle-popup' },
                        };
                        const mapped = placement ? slotMap[placement] : undefined;
                        setAdsStudioSeed({
                          targetScenarioId,
                          brand: template.brand,
                          idea: isZh ? template.promptZh : template.promptEn,
                          sizePack: 'single',
                          isGameSeed: isGame,
                          targetDeliverySlot: mapped?.slot,
                          preselectedSpecId: mapped?.specId,
                          sourceTemplateId: template.id,
                          sourceTemplateTitle: isZh ? template.titleZh : template.titleEn,
                          sourceTemplatePoster: template.poster,
                        });
                        onOpenScenario(targetScenarioId);
                      }}
                    >
                      <img
                        src={template.poster}
                        alt={isZh ? template.titleZh : template.titleEn}
                        draggable={false}
                      />
                      <span className="om-fr-showcase-meta">
                        <span className="om-fr-showcase-brand">{template.brand}</span>
                        <span className="om-fr-showcase-cta">
                          {isZh ? '进入场景生成' : 'Use style'}
                          <RemixIcon name="arrow-right-up-line" size={12} />
                        </span>
                      </span>
                    </Button>
                  ))}
                </div>
              ))}
            </div>

            <div className="om-fr-showcase-edge-fade om-fr-showcase-edge-fade--left" aria-hidden="true" />
            <div className="om-fr-showcase-edge-fade om-fr-showcase-edge-fade--right" aria-hidden="true" />

            <IconButton
              type="button"
              variant="secondary"
              size="md"
              className="om-fr-carousel-nav om-fr-carousel-nav--prev"
              aria-label={isZh ? '上一组作品' : 'Previous showcase'}
              icon={<RemixIcon name="arrow-left-s-line" size={18} />}
              onClick={event => {
                nudgeCarousel(-1);
                event.currentTarget.blur();
              }}
            />
            <IconButton
              type="button"
              variant="secondary"
              size="md"
              className="om-fr-carousel-nav om-fr-carousel-nav--next"
              aria-label={isZh ? '下一组作品' : 'Next showcase'}
              icon={<RemixIcon name="arrow-right-s-line" size={18} />}
              onClick={event => {
                nudgeCarousel(1);
                event.currentTarget.blur();
              }}
            />
          </div>

          {/* Dedicated 3-Zone Hairline-Divided Proof & Quick-Start Bar (Clean Separation, Zero Overlap) */}
          <div className="om-fr-container om-fr-proof-wrap">
            <div className="om-fr-proof-bar">
              <div className="om-fr-proof-cell om-fr-proof-stat">
                <strong className="om-fr-proof-num" lang="en">
                  {isPureGameTrack ? (isZh ? '4+ 类' : '4+ Kits') : '60+'}
                </strong>
                <p>
                  {isPureGameTrack
                    ? isZh
                      ? '覆盖封面与图标、商店截图、宣传视频、社媒素材，按需扩展游戏内优惠'
                      : 'Covers & icons, store screenshots, promo videos & social kits, plus optional in-game offers.'
                    : isZh
                      ? '精选大牌质感广告视觉、官网首屏与短片样片，换图即用'
                      : 'Curated editorial stills, landing pages, and ad film templates.'}
                </p>
              </div>

              <div className="om-fr-proof-cell om-fr-proof-stat">
                <strong className="om-fr-proof-num" lang="en">
                  {isPureGameTrack ? (isZh ? '一键直连' : '1-Click') : '1 → 4'}
                </strong>
                <p>
                  {isPureGameTrack
                    ? isZh
                      ? '直接同步游戏工作室作品，无需手动传图，一次延展全渠道尺寸规格'
                      : 'Sync your OpenGame project directly — no manual upload, every store ratio included.'
                    : isPureCommerceTrack
                      ? isZh
                        ? '1 份商品简介同步延展同系列主视觉、独立站首屏、带货短片与社媒帖'
                        : 'One product brief to cohesive hero stills, DTC landing pages, films, and posts.'
                      : isZh
                        ? '电商卖货 & 游戏宣发双场景：1 份简介出全套主视觉、商店页、短片与社媒帖'
                        : 'Commerce & game launches: one brief to key visuals, store pages, films, and posts.'}
                </p>
              </div>

              <div className="om-fr-proof-cell om-fr-proof-command">
                <div className="om-fr-proof-command-inner">
                  <div className="om-fr-proof-command-top">
                    <span className="om-fr-proof-command-label">
                      {isPureGameTrack
                        ? isZh
                          ? '粘贴 Steam / TapTap 链接，或输入游戏核心卖点'
                          : 'Paste a Steam / TapTap link or describe your game'
                        : isPureCommerceTrack
                          ? isZh
                            ? '粘贴商品链接或核心卖点，直接生成'
                            : 'Paste a product URL or campaign brief'
                          : isZh
                            ? '粘贴商品或游戏链接 / 卖点，直接生成'
                            : 'Paste a product, game URL, or campaign brief'}
                    </span>
                  </div>

                  <div className="om-fr-proof-input-row">
                    <input
                      type="text"
                      value={heroUrl}
                      aria-label={isZh ? '输入商品或游戏链接与卖点' : 'URL or campaign brief'}
                      placeholder={
                        isPureGameTrack
                          ? isZh
                            ? 'https://store.steampowered.com/... 或输入游戏名与核心玩法…'
                            : 'Steam / TapTap URL, or game title & hook…'
                          : isPureCommerceTrack
                            ? isZh
                              ? 'https://brand.com 或输入品牌名与核心卖点…'
                              : 'https://brand.com or describe your product offer…'
                            : isZh
                              ? 'https://brand.com 或 Steam / TapTap 链接，或输入核心卖点…'
                              : 'https://brand.com, Steam / TapTap URL, or campaign brief…'
                      }
                      onChange={event => setHeroUrl(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          handleHeroStart();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="om-fr-proof-submit-btn"
                      data-ready={heroUrl.trim() ? 'true' : undefined}
                      onClick={() => handleHeroStart()}
                    >
                      {isZh ? '快速生成' : 'Quick start'}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </header>

        <div className="om-fr-container om-fr-sections">
          {/* AGENT BENTO SHOWCASE — Scroll-Linked Sticky Stage + Simplified Right Agent Rail */}
          <section
            ref={bentoSectionRef}
            className="om-fr-section om-fr-section--bento-track"
            style={{ '--om-fr-bento-steps': agentShowcaseVariants.length } as CSSProperties}
            aria-labelledby="om-ads-bento-heading"
          >
            <div ref={bentoStickyRef} className="om-fr-bento-sticky">
              <div className="om-fr-section-head">
                <div>
                  <h2 id="om-ads-bento-heading" className="om-fr-section-title">
                    {isPureGameTrack ? (
                      isZh ? (
                        <>
                          <span>更快出宣发，更像大作，</span>
                          <span>而且每一张都能随时改</span>
                        </>
                      ) : (
                        <>
                          <span>Launch faster. Look AAA.</span>
                          <span>Still yours to refine.</span>
                        </>
                      )
                    ) : isZh ? (
                      <>
                        <span>更快出创意，更像大牌，</span>
                        <span>而且每一张都能随时改</span>
                      </>
                    ) : (
                      <>
                        <span>Faster campaigns. Better visuals.</span>
                        <span>Still yours to refine.</span>
                      </>
                    )}
                  </h2>
                </div>
              </div>

              <div className="om-fr-agent-bento">
                {/* Left Column: Single Focused Stage Synced 1-to-1 With Scroll, Right Tabs & Bottom Dots */}
                {(() => {
                  const bentoItem = activeAgentVariant;
                  return (
                    <div
                      data-active="true"
                      className="om-fr-bento-stage om-fr-bento-stage--single"
                      onClick={() => openAgentVariant(bentoItem)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          openAgentVariant(bentoItem);
                        }
                      }}
                    >
                      <div
                        key={`${bentoItem.id}-stack`}
                        className={bentoItem.isGame ? 'om-fr-bento-stack om-fr-bento-stack--game' : 'om-fr-bento-stack'}
                        aria-hidden="true"
                      >
                        {bentoItem.cards.map((card, idx) => {
                          const shape = 'shape' in card ? card.shape : undefined;
                          const overlay = 'overlay' in card ? card.overlay : undefined;
                          return (
                            <figure
                              key={`${bentoItem.id}-${idx}`}
                              className="om-fr-bento-layer"
                              data-layer={idx}
                              data-shape={shape}
                            >
                              <img src={card.img} alt="" draggable={false} />
                              {overlay?.kind === 'video' && (
                                <div className="om-fr-bento-video-overlay">
                                  <span className="om-fr-bento-play-btn">
                                    <RemixIcon name="play-fill" size={14} />
                                  </span>
                                  <span className="om-fr-bento-duration" lang="en">{overlay.duration}</span>
                                </div>
                              )}
                              {overlay?.kind === 'feature' && (
                                <span className="om-fr-bento-feature-badge">
                                  {isZh ? overlay.badgeZh : overlay.badgeEn}
                                </span>
                              )}
                              {overlay?.kind === 'offer' && (
                                <div className="om-fr-bento-offer-hud">
                                  <span className="om-fr-bento-offer-close">×</span>
                                  <div className="om-fr-bento-offer-bottom">
                                    <span className="om-fr-bento-offer-pill">
                                      {isZh ? overlay.badgeZh : overlay.badgeEn}
                                    </span>
                                    <span className="om-fr-bento-offer-cta">
                                      <strong>{overlay.price}</strong>
                                      <s>{overlay.origPrice}</s>
                                      <span>{isZh ? overlay.ctaZh : overlay.ctaEn}</span>
                                    </span>
                                  </div>
                                </div>
                              )}
                              {overlay?.kind !== 'offer' && (
                                <figcaption>{isZh ? card.labelZh : card.labelEn}</figcaption>
                              )}
                            </figure>
                          );
                        })}
                      </div>

                      <div className="om-fr-bento-stage-foot">
                        <div key={`${bentoItem.id}-caption`} className="om-fr-bento-caption">
                          <span className="om-fr-bento-eyebrow">
                            {isZh ? bentoItem.chipZh : bentoItem.chipEn}
                          </span>
                          <h3>{isZh ? bentoItem.stageTitleZh : bentoItem.stageTitleEn}</h3>
                          <p>{isZh ? bentoItem.stageDescZh : bentoItem.stageDescEn}</p>
                        </div>

                        <div
                          className="om-fr-stage-dots"
                          role="group"
                          aria-label={isZh ? '切换演示方向' : 'Switch preview direction'}
                          onClick={event => event.stopPropagation()}
                        >
                          {agentShowcaseVariants.map((item, dotIdx) => (
                            <Button
                              key={item.id}
                              variant="plain"
                              type="button"
                              className="om-fr-stage-dot"
                              aria-pressed={agentVariantIdx === dotIdx}
                              aria-label={isZh ? item.tagZh : item.tagEn}
                              onClick={() => selectAgentVariant(dotIdx)}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Right Agent Panel — Minimal Borderless Rail Synced 1-to-1 With Scroll */}
                <aside className="om-fr-agent-rail" aria-label={isZh ? 'AI 方案推演演示' : 'AI agent demo'}>
                  <div key={`${activeAgentVariant.id}-bubble`} className="om-fr-agent-bubble">
                    <span className="om-fr-agent-context-chip">
                      {isZh ? activeAgentVariant.chipZh : activeAgentVariant.chipEn}
                    </span>
                    <span className="om-fr-agent-bubble-text">
                      {isZh ? activeAgentVariant.promptZh : activeAgentVariant.promptEn}
                    </span>
                  </div>

                  <div
                    className="om-fr-agent-switches"
                    role="tablist"
                    aria-label={isZh ? '切换演示方向' : 'Switch preview direction'}
                  >
                    {agentShowcaseVariants.map((variant, idx) => (
                      <Button
                        key={variant.id}
                        variant="plain"
                        type="button"
                        role="tab"
                        aria-selected={agentVariantIdx === idx}
                        className="om-fr-agent-switch-btn"
                        onClick={() => selectAgentVariant(idx)}
                        onKeyDown={event => {
                          if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
                            event.preventDefault();
                            selectAgentVariant((idx + 1) % agentShowcaseVariants.length);
                          } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
                            event.preventDefault();
                            selectAgentVariant((idx - 1 + agentShowcaseVariants.length) % agentShowcaseVariants.length);
                          }
                        }}
                      >
                        <span className="om-fr-agent-switch-label">
                          <span className="om-fr-agent-switch-index" lang="en">{variant.indexLabel}</span>
                          <span>{isZh ? variant.tagZh : variant.tagEn}</span>
                        </span>
                        <RemixIcon name="arrow-right-line" size={13} className="om-fr-agent-switch-arrow" />
                      </Button>
                    ))}
                  </div>

                  <div className="om-fr-agent-composer">
                    <input
                      type="text"
                      value={agentFollowUp}
                      aria-label={isPureGameTrack ? (isZh ? '输入你的游戏或修改需求' : 'Describe your game or tweak style') : isZh ? '输入你的商品或修改需求' : 'Add follow up'}
                      placeholder={isPureGameTrack ? (isZh ? '输入你的游戏名或继续调整画面…' : 'Enter your game or tweak visuals…') : isZh ? '输入你的商品或继续调整风格…' : 'Add follow up…'}
                      onChange={event => setAgentFollowUp(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          handleHeroStart(agentFollowUp || (isZh ? activeAgentVariant.promptZh : activeAgentVariant.promptEn));
                        }
                      }}
                    />
                    <div className="om-fr-agent-composer-foot">
                      <span className="om-fr-agent-model" lang="en">OpenDesign Agent</span>
                      <Button
                        variant="plain"
                        type="button"
                        className="om-fr-agent-send"
                        aria-label={isZh ? '立即生成' : 'Send'}
                        onClick={() =>
                          handleHeroStart(agentFollowUp || (isZh ? activeAgentVariant.promptZh : activeAgentVariant.promptEn))
                        }
                      >
                        <RemixIcon name="arrow-up-line" size={14} />
                      </Button>
                    </div>
                  </div>
                </aside>
              </div>
            </div>
          </section>

          {/* SECTION 01 — Commercial Campaign Kits (hidden on pure Game track to avoid duplicating Bento + Game Templates) */}
          {!isPureGameTrack && (
            <section
              ref={kitsSectionRef}
              className="om-fr-section"
              aria-labelledby="om-ads-kits-heading"
            >
            <div className="om-fr-section-head">
              <div>
                <h2 id="om-ads-kits-heading" className="om-fr-section-title">
                  {isPureGameTrack
                    ? isZh
                      ? '游戏团队用宣发工作室批量打造什么'
                      : 'What game teams launch with Ads Studio'
                    : isPureCommerceTrack
                      ? isZh
                        ? '品牌与商家用宣发工作室批量打造什么'
                        : 'What commerce teams create with Ads Studio'
                      : isZh
                        ? '商家与游戏团队用宣发工作室批量打造什么'
                        : 'What teams create with Ads Studio'}
                </h2>
                <p className="om-fr-section-sub">
                  {isPureGameTrack
                    ? isZh
                      ? '从 OpenGame 可玩作品到上架买量，3 步一次交付商店全比例封面、实机截图、预告片与活动礼包'
                      : 'From OpenGame builds to store launch — ship covers, gameplay shots, trailers & offers in 3 steps.'
                    : isPureCommerceTrack
                      ? isZh
                        ? '按电商与品牌投放目标打包的旗舰全案，3 步引导一次交付可投放物料'
                        : 'Guided campaign kits built to ship multi-format commercial ad assets in minutes.'
                      : isZh
                        ? '按商业投放与游戏宣发目标打包的旗舰全案，3 步引导一次交付可投放物料'
                        : 'Guided campaign kits built to ship multi-format commercial & game launch assets in minutes.'}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="om-fr-secondary-cta"
                icon={<RemixIcon name="code-s-slash-line" size={14} />}
                onClick={() => {
                  reportAdsClick('ads_kits', 'open_scene', { sceneId: 'gemini-4-neon' });
                  launchScenarioOrCreate('gemini-4-neon');
                }}
              >
                <span>{isPureGameTrack ? (isZh ? '可玩交互代码套件' : 'Playable Code Kit') : isZh ? '交互代码动效套件' : 'Code Motion Kit'}</span>
                <RemixIcon name="arrow-right-line" size={14} />
              </Button>
            </div>

            {!isPureGameTrack && (
              <nav className="om-design-scene-tabs" aria-label={t('Workflow categories')}>
                {visibleKitScenes.map(item => {
                  const activeTab = effectiveKitScene === item.id;
                  return (
                    <Button
                      key={item.id}
                      type="button"
                      size="sm"
                      variant="plain"
                      className="om-nav-item"
                      aria-current={activeTab ? 'page' : undefined}
                      onClick={() => {
                        setScene(item.id);
                        reportAdsClick('ads_kits', 'category_select', { filter: item.id });
                        onCategory(item.id === 'ecommerce' ? 'campaign' : item.id === 'social' ? 'role' : null);
                      }}
                    >
                      {isZh ? item.zhLabel : t(item.label)}
                    </Button>
                  );
                })}
              </nav>
            )}

            {/* Pure-Outline Transparent Grid Frame (Framer Marketers Style: Clean Header Top -> Large Auto-Cycling Visual Below) */}
            <div className="om-fr-hairline-grid" data-cols={filteredScenarios.length}>
              {filteredScenarios.map((scenario, cellIdx) => {
                const copy = SHORT_CARD_COPY[scenario.id];
                const gameCopy = effectiveKitScene === 'game' ? GAME_CARD_COPY[scenario.id] : undefined;
                const frames = gameCopy ? gameCopy.covers : kitCarouselCovers[scenario.id];
                const frameIdx = frames && frames.length > 0
                  ? (kitsHoveredId === scenario.id ? 0 : (kitSlideTick + cellIdx) % frames.length)
                  : 0;
                const coverSrc = frames?.[frameIdx] ?? scenarioCover(scenario.id);
                const cardTitle = gameCopy
                  ? isZh
                    ? gameCopy.zhTitle
                    : gameCopy.title
                  : isZh
                    ? copy.zhTitle
                    : copy.title;
                const parts = gameCopy
                  ? isZh
                    ? gameCopy.zhParts
                    : gameCopy.parts
                  : isZh
                    ? copy.zhParts
                    : copy.parts;
                const launchKit = () => {
                  if (gameCopy) {
                    setAdsStudioSeed({
                      targetScenarioId: scenario.id,
                      brand: gameCopy.seedBrand,
                      idea: isZh ? gameCopy.seedIdeaZh : gameCopy.seedIdeaEn,
                      isGameSeed: true,
                      sizePack: 'multi-store',
                      sourceTemplateTitle: cardTitle,
                      sourceTemplatePoster: coverSrc,
                    });
                  }
                  reportAdsClick('ads_kits', 'open_scene', { sceneId: scenario.id, position: cellIdx });
                  launchScenarioOrCreate(scenario.id);
                };
                return (
                  <article
                    key={`${scene}:${scenario.id}`}
                    className="om-fr-hairline-cell"
                    data-scenario-card={scenario.id}
                    onMouseEnter={() => setKitsHoveredId(scenario.id)}
                    onMouseLeave={() => setKitsHoveredId(null)}
                    onClick={launchKit}
                  >
                    <div className="om-fr-cell-head">
                      <Button
                        type="button"
                        variant="plain"
                        className="om-ads-tpl-title-btn"
                        onClick={event => {
                          event.stopPropagation();
                          launchKit();
                        }}
                      >
                        <h3>{cardTitle}</h3>
                      </Button>
                      <span className="om-fr-cell-enter" aria-hidden="true">
                        <RemixIcon name="arrow-right-up-line" size={15} />
                      </span>
                    </div>

                    <div className="om-fr-cell-media">
                      {coverSrc ? (
                        <img
                          key={coverSrc}
                          src={coverSrc}
                          alt=""
                          className="om-fr-cell-img-fade"
                          decoding="async"
                          draggable={false}
                        />
                      ) : (
                        <CoverPlaceholder fill />
                      )}
                      {frames && frames.length > 1 && (
                        <span className="om-fr-cell-dots" aria-hidden="true">
                          {frames.map((_, dotIdx) => (
                            <i key={dotIdx} data-active={dotIdx === frameIdx || undefined} />
                          ))}
                        </span>
                      )}
                    </div>

                    <p className="om-fr-cell-parts">{parts.join(' · ')}</p>
                  </article>
                );
              })}
            </div>
          </section>
          )}

          {/* SECTION 02 — Curated Templates (Pure Dual-Track) */}
          <section
            ref={templatesSectionRef}
            className="om-fr-section"
            aria-labelledby="om-ads-templates-heading"
          >
            <div className="om-fr-section-head">
              <div>
                <h2 id="om-ads-templates-heading" className="om-fr-section-title">
                  {isPureGameTrack
                    ? isZh
                      ? '按游戏投放位挑模板，单张快试或扩全套'
                      : 'Game templates by placement — try one or build the kit'
                    : isZh
                      ? '按营销阶段挑模板，单张快试或扩全套'
                      : 'Ad templates by stage — try one or build the kit'}
                </h2>
                <p className="om-fr-section-sub">
                  {isPureGameTrack
                    ? isZh
                      ? '挑一张游戏宣发样片，直连游戏工作室作品或贴商店链接，一键出全渠道规格与买量片'
                      : 'Pick a game placement template, sync from Game Studio directly, and ship every store ratio.'
                    : isZh
                      ? '先选一张顺眼的商业样片 10 秒换图做同款，满意再一键扩展为同系列整套物料'
                      : 'Pick a proven creative to swap in your product in seconds, or expand it into a full cohesive campaign kit.'}
                </p>
              </div>

              <Button
                type="button"
                variant="plain"
                className="om-fr-track-link"
                onClick={() => selectVerticalTrack(isPureGameTrack ? 'commerce' : 'game')}
              >
                {isPureGameTrack ? (
                  <>
                    <span>{isZh ? '切换到商业广告' : 'Switch to Commercial Ads'}</span>
                    <RemixIcon name="arrow-right-line" size={13} />
                  </>
                ) : (
                  <>
                    <RemixIcon name="arrow-left-line" size={13} />
                    <span>{isZh ? '返回游戏宣发' : 'Back to Game Marketing'}</span>
                  </>
                )}
              </Button>
            </div>

            <AdsTemplateCollection
              root={hubScrollRef}
              active={active && !activeSkillId}
              activeSkillId={activeSkillId}
              defaultTab={effectiveKitScene === 'game' ? 'game' : 'all'}
              verticalTrack={verticalTrack}
              onSelectSkill={id => handleSkillSelect(activeSkillId === id ? null : id)}
              onOpenScenario={id => onOpenScenario(id)}
              onCreate={onCreate}
            />
          </section>

          {/* CLOSING CTA — Framer-Style Centered Bottom Prompt */}
          <section className="om-fr-closing" aria-label={isZh ? '立即开始' : 'Get started'}>
            <h2 className="om-fr-closing-title">
              {isPureGameTrack
                ? isZh
                  ? '下一款爆款游戏宣发，从这里开始'
                  : 'Your next game launch starts here'
                : isZh
                  ? '下一套爆款商业物料，从这里开始'
                  : 'Your next campaign starts here'}
            </h2>
            <p className="om-fr-closing-sub">
              {isPureGameTrack
                ? isZh
                  ? '直连游戏工作室作品或粘贴 Steam / TapTap 链接，3 分钟出齐全渠道封面、实机截图与买量预告。'
                  : 'Sync your Game Studio project or paste a Steam / TapTap link to ship store covers, screenshots, and trailers in minutes.'
                : isZh
                  ? '粘贴商品链接或输入一句核心卖点，3 分钟内产出整套可投放视觉、官网首屏与带货视频。'
                  : 'Paste a store link—or a brief—to generate studio visuals, landing pages, and ad clips in minutes.'}
            </p>
            <div className="om-fr-closing-bar">
              <input
                type="text"
                value={heroUrl}
                aria-label={isPureGameTrack ? (isZh ? '输入游戏链接与核心卖点' : 'Game URL or brief') : isZh ? '输入商品链接与核心卖点' : 'Product URL or brief'}
                placeholder={
                  isPureGameTrack
                    ? isZh
                      ? '粘贴 Steam / TapTap 链接，或输入游戏名与核心玩法…'
                      : 'Paste a Steam or TapTap URL, or describe your game…'
                    : isZh
                      ? '粘贴 Shopify / Amazon 链接，或输入品牌与核心卖点…'
                      : 'Paste a store URL, or describe your campaign…'
                }
                onChange={event => setHeroUrl(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    handleHeroStart();
                  }
                }}
              />
              <Button
                type="button"
                size="md"
                variant="primary"
                className="om-fr-primary-cta"
                onClick={() => handleHeroStart()}
              >
                {isZh ? '立即开始生成' : 'Start generating'}
              </Button>
            </div>
          </section>
        </div>
      </main>

      {heroRecreateTarget && (
        <AdsTemplateRecreateDialog
          template={heroRecreateTarget}
          onClose={() => setHeroRecreateTarget(null)}
          onCreateSingle={handleHeroCreateSingle}
          onUpgradeToKit={handleHeroUpgradeToKit}
          onOpenSkill={handleSkillSelect}
        />
      )}

      {activeSkillId && (
        <Suspense fallback={null}>
          <LazySkillsPage
            detailOnly
            studio={activeSkillStudio}
            skillId={activeSkillId}
            onSkillChange={handleSkillSelect}
            onCreate={onCreate}
            briefs={skillBriefs}
            hasProject={hasProject}
          />
        </Suspense>
      )}
    </div>
  );
}
