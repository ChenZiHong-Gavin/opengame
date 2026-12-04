// One tag vocabulary for game templates, leaderboards and community posts, so search and the MCP tools can
// filter all three the same way. Every tag has a stable lower-case hyphenated id made of its dimension and a
// value (`platform-wechat`, `stage-launch`), plus an English and a Simplified Chinese name. The names are
// content, like the community topic names: they travel with MCP results and are not Studio interface copy.
//
// Ids are a public contract: add tags freely, never rename or reuse one.

export type GameTagDimensionId =
  | 'type' | 'platform' | 'region' | 'genre' | 'mechanic' | 'monetization' | 'build' | 'stage' | 'signal';

export type GameTagLabel = { en: string; 'zh-CN': string };
export type GameTagDimension = GameTagLabel & { id: GameTagDimensionId; description: string };
export type GameTag = GameTagLabel & { id: string; dimension: GameTagDimensionId };

export const gameTagDimensions: GameTagDimension[] = [
  { id: 'type', en: 'Content type', 'zh-CN': '内容类型', description: 'What kind of community post it is.' },
  { id: 'platform', en: 'Game platform', 'zh-CN': '游戏平台', description: 'Where the game is played or published.' },
  { id: 'region', en: 'Region', 'zh-CN': '地区', description: 'Where the author, programme or audience is based.' },
  { id: 'genre', en: 'Genre', 'zh-CN': '品类', description: 'Broad genre; the first seven match the template genres.' },
  { id: 'mechanic', en: 'Core mechanic', 'zh-CN': '玩法', description: 'Specific loop; ids match the gameplay trend boards.' },
  { id: 'monetization', en: 'Monetization', 'zh-CN': '变现方式', description: 'How the game or programme pays.' },
  { id: 'build', en: 'How it was made', 'zh-CN': '制作方式', description: 'Tools and format used to make the game.' },
  { id: 'stage', en: 'Stage', 'zh-CN': '阶段', description: 'The step of making a game the content helps with.' },
  { id: 'signal', en: 'Signal', 'zh-CN': '信号', description: 'Why it is worth reading and how far to trust it.' },
];

const tag = (dimension: GameTagDimensionId, value: string, en: string, zh: string): GameTag =>
  ({ id: `${dimension}-${value}`, dimension, en, 'zh-CN': zh });

export const gameTags: GameTag[] = [
  // Content type: the four community feed types.
  tag('type', 'earnings', 'Who earned what', '谁赚了多少'),
  tag('type', 'platform', 'Platform programs', '平台激励与规则'),
  tag('type', 'howto', 'Publishing how-tos', '上架与过审经验'),
  tag('type', 'trend', 'Trending now', '最近在火'),

  // Game platform: the community feed platforms plus the publish targets that have no feed value yet.
  tag('platform', 'wechat', 'WeChat Mini Games', '微信小游戏'),
  tag('platform', 'douyin', 'Douyin Mini Games', '抖音小游戏'),
  tag('platform', 'douyin-interactive', 'Douyin Interactive Space', '抖音互动空间'),
  tag('platform', 'qq', 'QQ Mini Games', 'QQ 小游戏'),
  tag('platform', 'xiaohongshu', 'Xiaohongshu', '小红书'),
  tag('platform', 'taptap', 'TapTap', 'TapTap'),
  tag('platform', 'telegram', 'Telegram', 'Telegram'),
  tag('platform', 'itch', 'itch.io', 'itch.io'),
  tag('platform', 'steam', 'Steam', 'Steam'),
  tag('platform', 'web', 'Web', '网页游戏'),
  tag('platform', 'roblox', 'Roblox', 'Roblox'),
  tag('platform', 'poki', 'Poki', 'Poki'),
  tag('platform', 'crazygames', 'CrazyGames', 'CrazyGames'),
  tag('platform', 'youtube', 'YouTube Playables', 'YouTube Playables'),
  tag('platform', 'discord', 'Discord Activities', 'Discord Activities'),
  tag('platform', 'reddit', 'Reddit', 'Reddit'),
  tag('platform', 'tiktok', 'TikTok', 'TikTok'),
  tag('platform', 'mobile', 'App stores', '手机应用商店'),
  tag('platform', 'playable-ad', 'Playable ads', '可玩广告'),
  tag('platform', 'multi', 'Several platforms', '多个平台'),

  // Region: the community feed region codes.
  tag('region', 'global', 'Global', '全球'),
  tag('region', 'cn', 'China', '中国'),
  tag('region', 'us', 'United States', '美国'),
  tag('region', 'jp', 'Japan', '日本'),
  tag('region', 'kr', 'South Korea', '韩国'),
  tag('region', 'sea', 'Southeast Asia', '东南亚'),
  tag('region', 'tr', 'Türkiye', '土耳其'),
  tag('region', 'eu', 'Europe', '欧洲'),
  tag('region', 'in', 'India', '印度'),
  tag('region', 'br', 'Brazil', '巴西'),
  tag('region', 'uk', 'United Kingdom', '英国'),
  tag('region', 'ng', 'Nigeria', '尼日利亚'),

  // Genre: the seven template genres first, then the ones community posts already use.
  tag('genre', 'shooter', 'Shooter', '射击'),
  tag('genre', 'platformer', 'Platformer', '平台跳跃'),
  tag('genre', 'story', 'Visual novel', '视觉小说'),
  tag('genre', 'casual', 'Casual', '超休闲'),
  tag('genre', 'racing', 'Racing', '竞速'),
  tag('genre', 'horror', 'Horror', '恐怖'),
  tag('genre', 'strategy', 'Strategy', '策略塔防'),
  tag('genre', 'puzzle', 'Puzzle', '益智解谜'),
  tag('genre', 'simulation', 'Simulation', '模拟经营'),
  tag('genre', 'arcade', 'Arcade', '街机'),
  tag('genre', 'rpg', 'RPG', '角色扮演'),
  tag('genre', 'roguelike', 'Roguelike', '肉鸽'),

  // Core mechanic: the twelve gameplay trend ids, plus mechanics the feed topics name.
  tag('mechanic', 'match-merge', 'Match & Merge Puzzle', '消除合成闯关'),
  tag('mechanic', 'screw-puzzle', 'Physics Screw Puzzle', '物理拆螺丝'),
  tag('mechanic', 'parking-sort', 'Traffic & Arrow Sort', '挪车箭头消除'),
  tag('mechanic', 'roguelike-td', 'Roguelike Tower Defense', '肉鸽塔防割草'),
  tag('mechanic', 'organizing-unpack', 'Cozy Unpacking & Tidy', '治愈解压收纳'),
  tag('mechanic', 'simulation', 'Shop & Kitchen Tycoon', '模拟经营开店'),
  tag('mechanic', 'puzzle-casual', 'Block & Logic Puzzle', '益智方块解谜'),
  tag('mechanic', 'action-arcade', 'Arcade Drift & Dash', '街机漂移竞速'),
  tag('mechanic', 'rpg-idle', 'Idle Adventure RPG', '放置挂机冒险'),
  tag('mechanic', 'word-trivia', 'Word & Trivia Pairing', '文字脑洞益智'),
  tag('mechanic', 'slg-sim', 'Squad Tactics SLG', '轻策略 SLG'),
  tag('mechanic', 'stone-gacha', 'Gem Appraisal & Blind Box', '开石鉴宝盲盒'),
  tag('mechanic', 'ai-native', 'AI as the gameplay', 'AI 原生玩法'),
  tag('mechanic', 'typing', 'Typing', '打字'),

  // Monetization.
  tag('monetization', 'ads', 'Ads', '广告'),
  tag('monetization', 'iap', 'In-app purchases', '内购'),
  tag('monetization', 'premium', 'Paid upfront', '买断'),
  tag('monetization', 'subscription', 'Subscription', '订阅'),
  tag('monetization', 'sponsorship', 'Sponsorship', '赞助'),
  tag('monetization', 'revenue-share', 'Platform revenue share', '平台分成'),
  tag('monetization', 'creator-fund', 'Creator fund or incentive', '平台基金与激励'),
  tag('monetization', 'prize', 'Contest prize', '活动奖金'),
  tag('monetization', 'donation', 'Tips and donations', '打赏'),
  tag('monetization', 'none-yet', 'No revenue yet', '尚无收入'),

  // How it was made.
  tag('build', 'ai-generated', 'Built with AI', 'AI 生成'),
  tag('build', 'game-engine', 'Game engine', '游戏引擎'),
  tag('build', 'web-framework', 'Web framework', 'Web 框架'),
  tag('build', 'single-file-html', 'Single-file HTML', '单文件 HTML'),
  tag('build', 'platform-editor', 'Platform editor', '平台编辑器'),
  tag('build', 'solo-dev', 'Solo developer', '个人开发'),

  // Stage.
  tag('stage', 'build', 'Make', '做'),
  tag('stage', 'launch', 'Publish and pass review', '上架过审'),
  tag('stage', 'growth', 'Grow', '增长'),
  tag('stage', 'monetize', 'Monetize', '变现'),

  // Signal.
  tag('signal', 'hot', 'Hot where it was posted', '原帖热议'),
  tag('signal', 'official', 'Published by the platform', '平台官方发布'),
  tag('signal', 'evergreen', 'Long-cited reference', '长期参考'),
  tag('signal', 'self-reported', "Author's own claim", '作者自述'),
];

const tagsById = new Map(gameTags.map(entry => [entry.id, entry]));
const dimensionOrder = new Map(gameTagDimensions.map((dimension, index) => [dimension.id, index]));
const tagOrder = new Map(gameTags.map((entry, index) => [entry.id, index]));

export const GAME_TAG_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function gameTag(id: string): GameTag | undefined {
  return tagsById.get(id);
}

export function isGameTagId(id: unknown): id is string {
  return typeof id === 'string' && tagsById.has(id);
}

/** Known tags only, without duplicates, in table order (dimension first), so the same input always gives the same list. */
export function normalizeGameTags(ids: Iterable<unknown>): string[] {
  const known = new Set<string>();
  for (const id of ids) if (isGameTagId(id)) known.add(id);
  return [...known].sort((a, b) => (tagOrder.get(a) ?? 0) - (tagOrder.get(b) ?? 0));
}

export function gameTagsByDimension(): Array<GameTagDimension & { tags: GameTag[] }> {
  return [...gameTagDimensions]
    .sort((a, b) => (dimensionOrder.get(a.id) ?? 0) - (dimensionOrder.get(b.id) ?? 0))
    .map(dimension => ({ ...dimension, tags: gameTags.filter(entry => entry.dimension === dimension.id) }));
}

// How values that already exist elsewhere map onto tags, so templates and boards can be tagged without new data.

/** A template or leaderboard genre (`shared/game-contract.ts`) as a tag id; null for values outside the table. */
export function gameGenreTag(genre: string | null | undefined): string | null {
  const id = `genre-${genre ?? ''}`;
  return tagsById.has(id) ? id : null;
}

/** A gameplay trend mechanic id (`gameMarketTrends.ts`) as a tag id. */
export function gameMechanicTag(mechanic: string | null | undefined): string | null {
  const id = `mechanic-${mechanic ?? ''}`;
  return tagsById.has(id) ? id : null;
}

/** A publish target id (`gamePublish/platforms.ts`) as a tag id; the two Douyin targets keep separate tags. */
export function gamePublishPlatformTag(platform: string | null | undefined): string | null {
  const alias: Record<string, string> = { 'douyin-minigame': 'douyin', douyin: 'douyin-interactive' };
  const id = `platform-${alias[platform ?? ''] ?? platform ?? ''}`;
  return tagsById.has(id) ? id : null;
}

/** A gameplay trend region as tag ids: `jp-kr` is two regions and `h5` is the web platform, not a place. */
export function gameTrendRegionTags(region: string | null | undefined): string[] {
  if (region === 'jp-kr') return ['region-jp', 'region-kr'];
  if (region === 'h5') return ['platform-web'];
  const id = `region-${region ?? ''}`;
  return tagsById.has(id) ? [id] : [];
}
