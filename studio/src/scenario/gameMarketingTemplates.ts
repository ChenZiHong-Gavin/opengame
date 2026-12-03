import type { CuratedAdTemplate } from './curatedAdTemplates';
import gameCoverMonolithArt from './ad-templates/game-cover-monolith.webp';
import gameBentoMeridianBannerArt from './ad-templates/game-bento-meridian-banner.webp';
import gameBentoMeridianSocialArt from './ad-templates/game-bento-meridian-social.webp';
import gamePromoEmberfallArt from './ad-templates/game-promo-emberfall.webp';
import gameBentoEmberfallCombatArt from './ad-templates/game-bento-emberfall-combat.webp';
import gameBentoEmberfallWorldArt from './ad-templates/game-bento-emberfall-world.webp';
import gameSocialVoidrunnersArt from './ad-templates/game-social-voidrunners.webp';
import gameStoreKitefallArt from './ad-templates/game-store-kitefall.webp';
import gameBentoKitefallReelArt from './ad-templates/game-bento-kitefall-reel.webp';
import gameBentoKitefallOfferArt from './ad-templates/game-bento-kitefall-offer.webp';
import platformFrameSteam from './ad-templates/platform-frame-steam.webp';
import platformFrameTaptap from './ad-templates/platform-frame-taptap.webp';
import platformFrameX from './ad-templates/platform-frame-x.webp';
import platformFrameXhs from './ad-templates/platform-frame-xhs.webp';
import platformFrameDouyin from './ad-templates/platform-frame-douyin.webp';
import gameHeroOrbitalDriftArt from './ad-templates/game-hero-orbital-drift.webp';
import gameHeroLanternHarborArt from './ad-templates/game-hero-lantern-harbor.webp';
import gameHeroWindwardDuneArt from './ad-templates/game-hero-windward-dune.webp';
import gameHeroSolsticeOathArt from './ad-templates/game-hero-solstice-oath.webp';
import gameHeroPopOdysseyArt from './ad-templates/game-hero-pop-odyssey.webp';
import gameHeroSunlitIsleArt from './ad-templates/game-hero-sunlit-isle.webp';
import gameHeroAshenBladeArt from './ad-templates/game-hero-ashen-blade.webp';
import gameTplEmberKeepArt from './ad-templates/game-tpl-ember-keep.webp';
import gameTplApexVelocityArt from './ad-templates/game-tpl-apex-velocity.webp';
import gameTplMeadowMillArt from './ad-templates/game-tpl-meadow-mill.webp';
import gameTplAlpineGlideArt from './ad-templates/game-tpl-alpine-glide.webp';
import gameTplRelicVaultArt from './ad-templates/game-tpl-relic-vault.webp';

export const platformPreviewFrames = {
  steam: platformFrameSteam,
  taptap: platformFrameTaptap,
  x: platformFrameX,
  xiaohongshu: platformFrameXhs,
  douyin: platformFrameDouyin,
} as const;

export const gameMarketingArtwork = {
  monolithCover: gameCoverMonolithArt,
  meridianBanner: gameBentoMeridianBannerArt,
  meridianSocial: gameBentoMeridianSocialArt,
  emberfallPromo: gamePromoEmberfallArt,
  emberfallCombat: gameBentoEmberfallCombatArt,
  emberfallWorld: gameBentoEmberfallWorldArt,
  voidrunnersSocial: gameSocialVoidrunnersArt,
  kitefallStore: gameStoreKitefallArt,
  kitefallReel: gameBentoKitefallReelArt,
  kitefallOffer: gameBentoKitefallOfferArt,
  lootboxOffer: gameTplRelicVaultArt,
  evensongShot: gameHeroSolsticeOathArt,
  lanternfallShot: gameHeroLanternHarborArt,
  starfallShot: gameHeroOrbitalDriftArt,
  vice86Shot: gameTplApexVelocityArt,
  saltlineShot: gameTplAlpineGlideArt,
} as const;

export type GameTemplatePlacement = 'all' | 'cover' | 'social' | 'store' | 'video' | 'offer';

export const GAME_TEMPLATE_PLACEMENT_BY_ID: ReadonlyMap<string, Exclude<GameTemplatePlacement, 'all'>> = new Map([
  ['game-tpl-cover-monolith', 'cover'],
  ['game-tpl-cover-lanternfall', 'cover'],
  ['game-tpl-social-voidrunners', 'social'],
  ['game-tpl-social-vice86-post', 'social'],
  ['game-tpl-store-emberfall', 'store'],
  ['game-tpl-shot-evensong', 'store'],
  ['game-tpl-shot-saltline', 'store'],
  ['game-tpl-trailer-kitefall', 'video'],
  ['game-tpl-shot-starfall', 'video'],
  ['game-tpl-shot-vice86', 'video'],
  ['game-tpl-offer-lootbox', 'offer'],
  ['game-tpl-offer-battlepass', 'offer'],
]);

export type OutputSizeSpec<TId extends string = string> = {
  id: TId;
  ratio: '3:4' | '9:16' | '1:1' | '16:9';
  cssAspect: string;
  zhTitle: string;
  enTitle: string;
  zhDesc: string;
  enDesc: string;
  safeZoneZh: string;
  safeZoneEn: string;
};

export type GameSizeSpec = OutputSizeSpec<
  'bundle-popup' | 'revive-popup' | 'result-screen' | 'shop-icon' | 'event-banner'
>;

export type CommerceSizeSpec = OutputSizeSpec<
  'social-feed' | 'vertical-reel' | 'product-square' | 'web-banner'
>;

export const GAME_SIZE_SPECS: readonly GameSizeSpec[] = [
  {
    id: 'bundle-popup',
    ratio: '3:4',
    cssAspect: '3 / 4',
    zhTitle: '礼包弹窗',
    enTitle: 'Bundle Popup',
    zhDesc: '首购优惠、月卡和限时礼包 · 底部中央留空以放置 UI',
    enDesc: 'Starter packs, monthly pass & limited offers · clear bottom-center for UI',
    safeZoneZh: '底部中央 UI 留空区',
    safeZoneEn: 'Bottom-center UI zone',
  },
  {
    id: 'revive-popup',
    ratio: '3:4',
    cssAspect: '3 / 4',
    zhTitle: '复活弹窗',
    enTitle: 'Revive Popup',
    zhDesc: '适用于失败后付费或观看广告复活 · 中央留空以放置 UI',
    enDesc: 'Continue via IAP or rewarded video · clear center safe zone for UI',
    safeZoneZh: '中央 UI 留空区',
    safeZoneEn: 'Center UI safe zone',
  },
  {
    id: 'result-screen',
    ratio: '9:16',
    cssAspect: '9 / 16',
    zhTitle: '结算界面',
    enTitle: 'Result Screen',
    zhDesc: '单局完成和游戏结束界面 · 上半部分留空以显示统计数据',
    enDesc: 'Stage clear & game-over screen · clear upper half for stats & score',
    safeZoneZh: '上半部分统计数据留空区',
    safeZoneEn: 'Upper half stats safe zone',
  },
  {
    id: 'shop-icon',
    ratio: '1:1',
    cssAspect: '1 / 1',
    zhTitle: '商店图标',
    enTitle: 'Shop Icon',
    zhDesc: '金币堆、礼包箱和物品原画 · 采用便于抠像的纯色背景，而非透明 PNG',
    enDesc: 'Coins, chests & item art · solid cutout-friendly background, not transparent PNG',
    safeZoneZh: '纯色易抠像背景 · 居中图标',
    safeZoneEn: 'Solid cutout-ready backdrop',
  },
  {
    id: 'event-banner',
    ratio: '16:9',
    cssAspect: '16 / 9',
    zhTitle: '活动横幅',
    enTitle: 'Event Banner',
    zhDesc: '适用于运营活动位和精选横幅 · 一侧留空以放置文案',
    enDesc: 'LiveOps events & featured banners · clear one side for headline copy',
    safeZoneZh: '左侧文案留空区',
    safeZoneEn: 'Side headline copy zone',
  },
];

export const COMMERCE_SIZE_SPECS: readonly CommerceSizeSpec[] = [
  {
    id: 'social-feed',
    ratio: '3:4',
    cssAspect: '3 / 4',
    zhTitle: '种草主图',
    enTitle: 'Social Feed Card',
    zhDesc: '小红书、Instagram 信息流与详情首图 · 底部中央留空以放置标题与价格标',
    enDesc: 'Xiaohongshu & Instagram feed hero · clear bottom-center for title & price badge',
    safeZoneZh: '底部中央标题与价格区',
    safeZoneEn: 'Bottom-center title & offer zone',
  },
  {
    id: 'vertical-reel',
    ratio: '9:16',
    cssAspect: '9 / 16',
    zhTitle: '竖屏投流',
    enTitle: 'Vertical Reel Ad',
    zhDesc: '抖音、TikTok 与 Reels 全屏短片 · 上下留空避开交互与 CTA 按钮',
    enDesc: 'TikTok, Reels & Stories full-screen · clear top & bottom UI overlays',
    safeZoneZh: '上下 UI 避让安全区',
    safeZoneEn: 'Top & bottom UI safe zone',
  },
  {
    id: 'product-square',
    ratio: '1:1',
    cssAspect: '1 / 1',
    zhTitle: '电商方图',
    enTitle: 'Catalog Square',
    zhDesc: '商品橱窗、SKU 列表与搜索主图 · 主体居中，纯色或干净背景便于裁切',
    enDesc: 'Storefront SKU & catalog square · centered product on clean cutout backdrop',
    safeZoneZh: '居中主图 · 纯净易裁切背景',
    safeZoneEn: 'Centered product · clean backdrop',
  },
  {
    id: 'web-banner',
    ratio: '16:9',
    cssAspect: '16 / 9',
    zhTitle: '官网横幅',
    enTitle: 'Web Hero Banner',
    zhDesc: '独立站首屏与活动专题 Banner · 一侧留空以放置主标题与行动按钮',
    enDesc: 'Landing hero & promo banner · clear one side for headline & CTA button',
    safeZoneZh: '左侧文案与 CTA 留空区',
    safeZoneEn: 'Side headline & CTA zone',
  },
];

export const GAME_WIDE_TEMPLATE_IDS = new Set([
  'game-tpl-cover-monolith',
  'game-tpl-cover-lanternfall',
  'game-tpl-store-emberfall',
  'game-tpl-social-voidrunners',
  'game-tpl-social-vice86-post',
  'game-tpl-trailer-kitefall',
  'game-tpl-offer-lootbox',
  'game-tpl-offer-battlepass',
  'game-tpl-shot-evensong',
  'game-tpl-shot-saltline',
  'game-tpl-shot-starfall',
  'game-tpl-shot-vice86',
]);

export const gameMarketingTemplates: readonly CuratedAdTemplate[] = [
  {
    id: 'game-tpl-cover-monolith',
    brand: 'ORBITAL DRIFT',
    category: 'brand-launch',
    titleZh: '星际探索科幻 · 电影级全商店首发主视觉',
    titleEn: 'Sci-Fi Exoplanet · Cinematic Store Launch Cover',
    subZh: '冷峻冰川玄武岩与金色日蚀构图，适配 Steam / TapTap / 社媒首发',
    subEn: 'Atmospheric basalt glacier & solar eclipse art built for store launches',
    badgeZh: '游戏封面',
    badgeEn: 'Game Cover',
    funnelStageZh: '游戏封面 · 全商店比例',
    funnelStageEn: 'Game Cover · All Store Ratios',
    poster: gameHeroOrbitalDriftArt,
    aspect: '3:4',
    promptZh: '为星际科幻探索游戏生成电影级首发主视觉封面：异星玄武岩与冰川悬崖上的宇航探险者、温暖琥珀车灯探测车与云层间破晓的金色环状行星日蚀，适配 Steam 920×430、TapTap 16:9 与社媒首发。',
    promptEn: 'Create a next-gen AAA sci-fi exploration key art: lone spacesuit explorer and amber-lit rover on a wet basalt-and-ice canyon ridge beneath a ringed planet and golden solar eclipse.',
    scenarioId: 'design-full-chain',
    createModality: 'image',
  },
  {
    id: 'game-tpl-store-emberfall',
    brand: 'ASHEN BLADE',
    category: 'brand-launch',
    titleZh: '次世代东方动作 · Steam 电影感主视觉',
    titleEn: 'Eastern Action RPG · Cinematic Steam Hero Art',
    subZh: '水墨暗调氛围与极简金属标题，高质感主机级商店头图',
    subEn: 'Atmospheric ink-wash lighting & minimalist metallic title for Steam',
    badgeZh: '商店截图',
    badgeEn: 'Store Shots',
    funnelStageZh: '商店截图 · TapTap / Steam',
    funnelStageEn: 'Store Shots · Listing Ready',
    poster: gameHeroAshenBladeArt,
    aspect: '3:4',
    promptZh: '生成次世代东方暗黑动作游戏 Steam 主视觉与商店展示图：雨夜青瓦屋檐上的黑衣剑客、水墨云雾与火星光影，左侧大面积留白放置极简金属衬线主标题。',
    promptEn: 'Create next-gen UE5 Eastern dark-action RPG Steam key art: lone cloaked swordsman on rain-slicked dark slate roof with atmospheric mist, embers, and minimalist metallic title.',
    scenarioId: 'design-full-chain',
    createModality: 'image',
  },
  {
    id: 'game-tpl-social-voidrunners',
    brand: 'LANTERN HARBOR',
    category: 'product-ads',
    titleZh: '海岸冒险独立游戏 · 蓝调灯塔社媒宣发主图',
    titleEn: 'Coastal Adventure · Blue-Hour Harbor Key Art',
    subZh: '深海蓝调与暖金渔港灯火，小红书 / X / Steam 社区高收藏风格',
    subEn: 'Warm glowing cliffside lighthouse & schooner art built for social feeds',
    badgeZh: '社媒图片',
    badgeEn: 'Social Graphic',
    funnelStageZh: '社媒图片 · X / 小红书 / 抖音',
    funnelStageEn: 'Social Graphic · Feed Ready',
    poster: gameHeroLanternHarborArt,
    aspect: '3:4',
    promptZh: '生成高质感海岸冒险独立游戏社媒宣发主视觉：蓝调黄昏下的悬崖灯塔渔港小镇、暖金色木屋窗灯倒映海面、双桅木帆船驶过青苔海蚀柱，适配 X / 小红书 / 抖音。',
    promptEn: 'Generate stylized painterly Nordic cliffside harbor adventure key art at blue-hour twilight with beaming stone lighthouse, glowing cottages, and wooden schooner.',
    scenarioId: 'black-friday',
    createModality: 'image',
  },
  {
    id: 'game-tpl-trailer-kitefall',
    brand: 'POP ODYSSEY',
    category: 'brand-launch',
    titleZh: '潮玩 3D 平台冒险 · 预告片与商店主视觉',
    titleEn: 'Tactile 3D Platformer · Flagship Pop Key Art',
    subZh: '奶油黄与钴蓝撞色潮玩质感，Switch / App Store / 抖音吸睛风格',
    subEn: 'Matte vinyl 3D character art with crisp daylight studio color blocking',
    badgeZh: '宣传视频',
    badgeEn: 'Promo Video',
    funnelStageZh: '宣传视频 · 横版 + 9:16 竖版',
    funnelStageEn: 'Promo Video · 16:9 & 9:16',
    poster: gameHeroPopOdysseyArt,
    aspect: '3:4',
    promptZh: '生成潮玩质感 3D 平台冒险游戏宣发封面与预告主视觉：戴珊瑚橙大耳机的奶白机器猫跃过浮动奶油黄方块与彩星纸屑，明快钴蓝晴空与哑光软胶材质。',
    promptEn: 'Create a tactile designer-vinyl 3D platformer key visual: matte cream robot-cat with coral headphones leaping across floating butter-yellow islands under a crisp cobalt sky.',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
  },
  {
    id: 'game-tpl-offer-lootbox',
    brand: 'SUNLIT ISLE',
    category: 'ecommerce',
    titleZh: '治愈海岛冒险 · 首发限定特典与周边礼包',
    titleEn: 'Cozy Island Adventure · Launch Edition Visual',
    subZh: '清新 3D 海岛风车与柔和日光氛围，适配首发活动与特典页',
    subEn: 'Sun-drenched stylized coastal world for launch editions & promos',
    badgeZh: '游戏内促销',
    badgeEn: 'In-Game Offers',
    funnelStageZh: '首发特典 · 活动横幅 / 礼包',
    funnelStageEn: 'Launch Offer · Banner & Bundle',
    poster: gameHeroSunlitIsleArt,
    aspect: '3:4',
    promptZh: '制作治愈系海岛冒险游戏首发特典视觉：金色日光下的海岛风车村落、旅人与圆润小机器人远眺碧海蓝天，预留活动标题与领取按钮安全区。',
    promptEn: 'Create a luminous cozy indie island launch edition visual with explorer and robot overlooking sunlit coastal windmills and clean promo safe zones.',
    scenarioId: 'black-friday',
    createModality: 'image',
  },
  {
    id: 'game-tpl-shot-evensong',
    brand: 'SOLSTICE OATH',
    category: 'brand-launch',
    titleZh: '厚涂油画幻想 RPG · 商店详情艺术主图',
    titleEn: 'Painterly Fantasy RPG · Storefront Prestige Art',
    subZh: '古典油画笔触与金色暮光逆光，高辨识度 Steam 首页推荐视觉',
    subEn: 'Museum-grade oil & gouache key art with dramatic golden-hour lighting',
    badgeZh: '商店截图',
    badgeEn: 'Store Shots',
    funnelStageZh: '商店主视觉 · Steam / TapTap',
    funnelStageEn: 'Store Hero · Steam & TapTap',
    poster: gameHeroSolsticeOathArt,
    aspect: '3:4',
    promptZh: '生成高质感厚涂油画幻想 RPG 商店主视觉：金色暮光下的大理石露台、深红象牙金礼服剑士回眸、悬浮古水道与飘落玉兰花瓣，古典油画明暗质感。',
    promptEn: 'Create museum-grade painterly oil-and-gouache fantasy RPG key art: swordswoman in crimson and ivory-gold coat on sunlit marble terrace with floating aqueducts and golden petals.',
    scenarioId: 'design-full-chain',
    createModality: 'image',
  },
  {
    id: 'game-tpl-shot-starfall',
    brand: 'WINDWARD DUNE',
    category: 'product-ads',
    titleZh: '诗意沙海独立冒险 · 买量预告与新品节封面',
    titleEn: 'Poetic Desert Indie · Next Fest & Reel Key Art',
    subZh: '清线手绘与陶土粉杏渐变，小红书 / Steam 新品节高收藏画风',
    subEn: 'Moebius ligne-claire pastel desert art built for Next Fest & XHS',
    badgeZh: '宣传视频',
    badgeEn: 'Promo Video',
    funnelStageZh: '独立佳作 · 新品节 + 竖屏预告',
    funnelStageEn: 'Indie Showcase · Next Fest + Reel',
    poster: gameHeroWindwardDuneArt,
    aspect: '3:4',
    promptZh: '生成诗意手绘独立冒险游戏新品节主视觉与预告片首图：清线法漫质感、暖陶土沙丘与薄荷晴空下的象牙巨型拱门遗迹，披风旅人驾驭浮空滑艇划过沙海。',
    promptEn: 'Create Moebius ligne-claire indie adventure key art: cloaked traveler gliding on a sleek hover-skiff across terracotta dunes toward colossal ivory arches beneath a pastel sky.',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
  },
  {
    id: 'game-tpl-shot-vice86',
    brand: 'APEX VELOCITY',
    category: 'product-ads',
    titleZh: '次世代海岸竞速 · 预告片与高燃买量首帧',
    titleEn: 'Coastal Hypercar · Trailer & UA Video Key Frame',
    subZh: '雨夜滨海弯道光轨与写实反光，适配 16:9 预告与 9:16 买量短片',
    subEn: 'Dusk coastal viaduct drift cinematography built for trailers & reels',
    badgeZh: '宣传视频',
    badgeEn: 'Promo Video',
    funnelStageZh: '买量短片 · 竞速高点击钩子',
    funnelStageEn: 'UA Video · High-CTR Racing Hook',
    poster: gameTplApexVelocityArt,
    aspect: '3:4',
    promptZh: '为原创次世代竞速游戏生成黄昏海岸高架弯道漂移预告主视觉：哑光石墨铜色概念超跑疾驰在雨湿海景弯道，拉出温暖琥珀尾灯长曝光光轨，无任何真实车标。',
    promptEn: 'Generate original dusk coastal highway racing trailer key art: matte-graphite and copper concept hypercar drifting cleanly on rain-slicked viaduct with amber tail-light trails.',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
  },
  {
    id: 'game-tpl-cover-lanternfall',
    brand: 'EMBER KEEP',
    category: 'brand-launch',
    titleZh: '暗黑策略堡垒 · Steam / TapTap 等距主封面',
    titleEn: 'Dark-Fantasy Strategy · Isometric Citadel Cover',
    subZh: '俯视角熔岩要塞与青蓝符文传送门，适配 920×430 与 1024×500',
    subEn: 'Stylized isometric bastion & runic portal sized for Steam & Play',
    badgeZh: '游戏封面',
    badgeEn: 'Game Cover',
    funnelStageZh: '游戏封面 · Steam / TapTap',
    funnelStageEn: 'Game Cover · Store Capsule',
    poster: gameTplEmberKeepArt,
    aspect: '3:4',
    promptZh: '为原创暗黑策略建造游戏生成高质感俯视角石堡封面：熔岩深渊之上的中世纪石砌要塞、火盆石桥与中央发光青蓝符文传送门，无版权角色与杂乱 UI。',
    promptEn: 'Create original isometric dark-fantasy strategy cover art: intricate stone citadel over a molten-amber chasm with brazier-lit bridges and a glowing teal runic portal.',
    scenarioId: 'design-full-chain',
    createModality: 'image',
  },
  {
    id: 'game-tpl-shot-saltline',
    brand: 'ALPINE GLIDE',
    category: 'brand-launch',
    titleZh: '开放世界滑翔探索 · 商店详情卖点套图',
    titleEn: 'Alpine Exploration · Storefront Feature Visual',
    subZh: '雪山冰湖高空滑翔视角，高纵深感商店详情首图模板',
    subEn: 'High-altitude paragliding vista crafted for Steam & TapTap slides',
    badgeZh: '商店截图',
    badgeEn: 'Store Shots',
    funnelStageZh: '商店截图 · 开放世界探索',
    funnelStageEn: 'Store Shots · Open-World Vista',
    poster: gameTplAlpineGlideArt,
    aspect: '3:4',
    promptZh: '生成原创开放世界探索游戏商店展示主图：清晨金光中的雪山翠谷与冰川湖泊，探险者乘陶土色滑翔伞飞越云海驶向山巅古代风力观星台。',
    promptEn: 'Create original open-world alpine exploration store feature art: lone explorer paragliding across golden clouds and turquoise glacier lakes toward a sunlit stone observatory.',
    scenarioId: 'design-full-chain',
    createModality: 'image',
  },
  {
    id: 'game-tpl-social-vice86-post',
    brand: 'MEADOW MILL',
    category: 'product-ads',
    titleZh: '田园建造模拟 · 小红书 / 新品节种草主图',
    titleEn: 'Cozy Village Builder · Social & Next Fest Card',
    subZh: '微缩风车面包房与玻璃花房光影，高收藏治愈模拟宣发模板',
    subEn: 'Sunlit miniature windmill & greenhouse diorama built for XHS & Steam',
    badgeZh: '社交媒体图片',
    badgeEn: 'Social Graphics',
    funnelStageZh: '社交媒体图片 · 小红书 / Steam',
    funnelStageEn: 'Social Graphics · Cozy Showcase',
    poster: gameTplMeadowMillArt,
    aspect: '3:4',
    promptZh: '生成原创治愈田园建造游戏社媒种草主图：金色午后阳光下的微缩山坡风车烘焙坊、玻璃花房、阶梯菜园与薰衣草花田，远眺湛蓝河谷。',
    promptEn: 'Create original cozy builder social graphic: sunlit miniature hillside windmill bakery, glass greenhouse, terraced vegetable beds, and lavender fields overlooking a blue valley.',
    scenarioId: 'black-friday',
    createModality: 'image',
  },
  {
    id: 'game-tpl-offer-battlepass',
    brand: 'RELIC VAULT',
    category: 'ecommerce',
    titleZh: '典藏季票与 DLC · 暗黑质感道具陈列模板',
    titleEn: 'Collector Pass & DLC · Artifact Showcase Banner',
    subZh: '黄铜星盘、蓝晶沙漏与火漆星图，底部预留价格与领取安全区',
    subEn: 'Tactile collector artifacts on dark slate with clean lower CTA safe zone',
    badgeZh: '游戏内优惠',
    badgeEn: 'In-Game Offers',
    funnelStageZh: '游戏内优惠 · 季票 / DLC / 典藏版',
    funnelStageEn: 'In-Game Offers · Pass & DLC',
    poster: gameTplRelicVaultArt,
    aspect: '3:4',
    promptZh: '生成高级典藏版与季票宣传模板图：暗灰石板上精致陈列原创黄铜星盘罗盘、蓝晶沙漏、黑曜金徽章与火漆封缄星图卷轴，暖金轮廓光且底部留暗色安全区放价格与按钮。',
    promptEn: 'Create luxury tabletop RPG collector edition promo art: brass astrolabe, sapphire hourglass, obsidian medallion, and wax-sealed star chart on dark slate with lower CTA safe space.',
    scenarioId: 'black-friday',
    createModality: 'image',
  },
];
