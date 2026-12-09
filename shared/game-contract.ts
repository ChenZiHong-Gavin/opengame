/**
 * Game Studio contract shared by Studio (studio/src/motion/game) and the local
 * service (game-projects.ts, mounted at /api/games/).
 *
 * Flow: pick genre / style / setting → one-line single-player brief → the Agent
 * interviews, fixes a style formula, writes the game and validates it → the game
 * is published to the local game market where anyone can play it and remix it.
 */

import type { ExternalMcpOrigin } from './external-mcp-origin.ts';
import type { GameAdsManifest } from '../packages/opengame-sdk/src/modules/ads/types.ts';

export const gameGenres = ['shooter', 'platformer', 'story', 'casual', 'racing', 'horror', 'strategy'] as const;
export const gameStyles = ['pixel', 'minimal', 'ascii', 'voxel', 'anime', '3d'] as const;
export const gameSettings = ['medieval', 'cyberpunk', 'retro', 'modern', 'space', 'fantasy'] as const;

// Keep withdrawn templates out of the catalogue and its direct play routes.
const withdrawnGameTemplates = new Set(['school-tycoon-3d', 'arrow-pop-clear', 'shaman-block-pop']);
export const isListedGameTemplate = (id: string): boolean => !withdrawnGameTemplates.has(id);

export type GameGenre = typeof gameGenres[number];
export type GameStyle = typeof gameStyles[number];
export type GameSetting = typeof gameSettings[number];

export const gameGenreLabels: Record<GameGenre, string> = {
  shooter: 'Shooter',
  platformer: 'Platformer',
  story: 'Visual novel',
  casual: 'Casual',
  racing: 'Racing',
  horror: 'Horror',
  strategy: 'Strategy',
};

/** Lifecycle of a game project. Only `published` games appear in Explore. */
export type GameStatus = 'draft' | 'building' | 'ready' | 'published' | 'failed';
/** Whether a game workspace contains directly editable source files or a pre-compiled engine bundle (e.g. Cocos Creator). */
export type GameEditableKind = 'source' | 'compiled-bundle';

export type GameBrief = {
  prompt: string;
  genre: GameGenre | null;
  style: GameStyle | null;
  setting: GameSetting | null;
  multiplayer: boolean;
  /** Screen shape the game is built for; portrait is a 9:16 phone layout. Defaults to landscape. */
  orientation?: 'landscape' | 'portrait';
  /** Portrait only: build a playable ad (instant play, hand tutorial, short levels, end card with a call to action) instead of a regular game. */
  playableAd?: boolean;
};

export type GameCard = {
  id: string;
  title: string;
  /** The workspace owner named the game explicitly. Keep it when the Agent revises the game. */
  titleCustomized?: boolean;
  description: string;
  genre: GameGenre;
  style: GameStyle | null;
  setting: GameSetting | null;
  multiplayer: boolean;
  /** Max players per room; 1 for single-player games. */
  maxPlayers: number;
  /** Portrait games are built for a phone held upright (9:16); the stage shows them in a phone-shaped frame. */
  orientation?: 'portrait' | 'landscape';
  /** True when the game was built as a playable ad. */
  playableAd?: boolean;
  status: GameStatus;
  /** Studio-relative or absolute URL of the cover image. */
  cover: string | null;
  /** URL that loads the playable game (an HTML page). */
  playUrl: string;
  plays: number;
  likes: number;
  dislikes: number;
  /** The current viewer's reaction and favourite state. */
  reaction: -1 | 0 | 1;
  favorite: boolean;
  /** `template` games ship with OpenMotion; `mine` games were made in this workspace; `community` games are external links. */
  source: 'template' | 'mine' | 'community';
  /** Indicates whether files are directly editable source code or a pre-compiled bundle (e.g. Cocos Creator). */
  editableKind?: GameEditableKind;
  /** Community games open on the creator's own site and cannot be remixed here. */
  external?: { url: string; author: string; postUrl: string; model: string; embeddable: boolean };
  remixOf: string | null;
  /** Looks and numbers the player may change without an Agent turn; only built-in templates declare them. */
  remix?: GameRemixSpec;
  controls: string;
  /** Optional per-locale title, description and controls shipped with the game (e.g. { 'zh-CN': { title, description } }). */
  i18n?: Record<string, { title?: string; description?: string; controls?: string }>;
  /** Optional featured curation tags (e.g. "TOP赚钱") exposed as visible card badges and market filters. */
  tags?: string[];
  /** Optional expanded 12-genre catalog taxonomy id matching the `genre-*` dimension in `shared/game-tags.ts`. */
  genreId?: string;
  /** Optional normalized cross-surface tag ids from `shared/game-tags.ts`. */
  tagIds?: string[];
  /** Optional editorial badge ids from `shared/game-tags.ts` (e.g. "hot", "top-earning"). */
  badges?: string[];
  /** Latest trailer job for this game, if one was started. */
  trailer?: GameTrailer;
  /** Cached cloud share play summary for owner-created games, when published. */
  shareStats?: {
    status: 'published' | 'stopped';
    plays: number;
    uniquePlayers: number;
  };
  /** Provenance recorded when an external MCP client creates, edits, or presents this workspace game. */
  mcpOrigin?: ExternalMcpOrigin;
  /** Persisted quick-remix look, numbers, hero, and drawn-theme asset overrides saved on this copy. */
  remixState?: GameRemixState;
  /** Optional public ad placements manifest declared in game.json (channel-agnostic; never stores real ad unit IDs). */
  ads?: GameAdsManifest;
  createdAt: string;
  updatedAt: string;
};

/**
 * Trailer pipeline: the server records gameplay headlessly, then composes a short trailer as an OpenMotion video
 * project (title card from the cover, gameplay highlights, controls/invite end card) and renders an MP4.
 * POST /api/games/:id/trailer starts or restarts it; GET /api/games/:id/trailer reads the latest job.
 */
export type GameTrailerStatus = 'recording' | 'composing' | 'rendering' | 'ready' | 'failed';
export type GameTrailer = {
  status: GameTrailerStatus;
  /** 0–1 overall progress, when known. */
  progress?: number;
  /** Served MP4 of the finished trailer (game-relative URL under /api/games/:id/play/). */
  videoUrl?: string;
  /** Raw gameplay clips recorded for the trailer. */
  clips?: string[];
  /** The OpenMotion video project, so the user can keep editing the trailer in the Motion editor. */
  projectId?: string;
  error?: string;
  updatedAt: string;
};

/** A game folder the catalog could not read (an interrupted create or a malformed game.json); the other games still load. */
export type GameCatalogIssue = { id: string; message: string };
export type GameCatalog = { games: GameCard[]; issues?: GameCatalogIssue[]; templateSource?: 'prism' };

/**
 * Looks and tunable numbers a template lets the player change without an Agent turn.
 * A remix-aware game reads `?skin=<id>` and `?<param>=<value>` on load, applies
 * `postMessage({ type: 'og-tune', params })` and `{ type: 'og-asset', name, src }` while running, freezes
 * the round on `{ type: 'og-pause' }` until `{ type: 'og-resume' }`, and
 * reports `{ type: 'og-state', event }` (`ready`, `level_clear`, ...) to its parent window.
 */
export type HeroAiView = 'side' | 'top-down' | 'rear' | 'front';
export type HeroAiSubject = 'character' | 'vehicle' | 'object';

export type GameRemixSpec = {
  /**
   * The first look is the original. `thumb`, `hero` (the look's own hero picture) and each ready-made
   * hero `src` are files inside the game's playable bundle.
   */
  skins: Array<{ id: string; name: string; thumb: string; hero?: string; heroes?: Array<{ id: string; name: string; src: string }> }>;
  params: Array<{ id: string; label: string; min: number; max: number; step: number; default: number; unit?: string }>;
  /** Name of the picture the player may replace with their own. */
  heroAsset?: string;
  /**
   * What the replaceable picture is, when it is not a hero: an English i18n key such as "block" or "flower".
   * The section then reads "Put your own block in" (换成我的方块); without it, "Put your own hero in" (换成我的).
   */
  heroNoun?: string;
  /**
   * Offers drawing a hero with the account's image models; it follows the account rules of AI media generation.
   * `view` is how the game shows its hero (default side view facing right); `subject` is what the hero is:
   * a character (default), a vehicle, or a plain object such as a block or a rune.
   */
  heroAi?: { enabled: boolean; view?: HeroAiView; subject?: HeroAiSubject };
  /**
   * Offers drawing a whole new theme with the account's image models, under the same account rules as `heroAi`.
   * Each part is one picture of the bundle the game swaps live by name (`og-asset` with `name: asset`); see ThemeAiPart.
   */
  themeAi?: { enabled: boolean; parts: ThemeAiPartSpec[] };
};

/**
 * One picture of an AI-drawn theme, all read from the template's card:
 * - `asset`: the name the game takes in `og-asset`; `file`: the bundle file it replaces (to put the original back).
 * - `role`: `scene` (the backdrop the play happens on, drawn first and used as the style reference), `sky` (a strip
 *   above the scene), `hero` (the hero picture; `view` / `subject` default to `heroAi`'s), `prop` (any other object).
 * - `width` × `height`: the picture the game gets; `transparent`: a cut-out on a transparent background (default for
 *   `hero` and `prop`); `clearTop`: share of a scene's top edge faded out so a sky drawn behind it shows through.
 * - `describe`: what the picture shows in this game (English, sent to the image model with the player's theme).
 * - `fit`: how the game fits the picture into the original's frame: `cover` fills it (default for backdrops, and for
 *   tiles that must join), `contain` keeps the whole picture (default for cut-outs).
 */
export type ThemeAiPartSpec = {
  asset: string; role: 'scene' | 'sky' | 'hero' | 'prop'; file?: string;
  width?: number; height?: number; transparent?: boolean; clearTop?: number;
  describe?: string; view?: HeroAiView; subject?: HeroAiSubject; fit?: 'cover' | 'contain';
};

/** One persisted or incoming asset override (such as an AI-drawn theme part) for a remix copy. */
export type GameRemixAssetOverride = {
  /** Game-relative file path once persisted, or an image data URL while being sent from Studio. */
  src: string;
  fit?: 'cover' | 'contain';
};

/** Quick-remix selection persisted on a workspace copy's `game.json` so shares, exports, and reloads match Studio. */
export type GameRemixState = {
  skinId: string;
  params: Record<string, number>;
  /** Game-relative path of the replacement hero picture (e.g. `heroes/h6.png` or `remix-assets/hero-...png`). */
  hero?: string;
  /** Asset key in the game bundle replaced by `hero` (from template `remix.heroAsset`, e.g. `car`). */
  heroAsset?: string;
  /** Additional live asset overrides (e.g. AI-drawn theme parts) keyed by asset name. */
  assets?: Record<string, GameRemixAssetOverride>;
  /** True when the Agent redrew the hero file directly so a drawn theme's hero does not cover it. */
  agentHero?: boolean;
};

/** Payload sent by Studio to save quick-remix state on an existing workspace copy. */
export type GameRemixStateInput = {
  skinId?: string;
  params?: Record<string, number>;
  /** Game-relative file path or `data:image/...` URL for uploaded/AI-drawn hero. */
  hero?: string | null;
  heroAsset?: string | null;
  /** Live asset overrides (game-relative file paths or `data:image/...` URLs for AI-drawn themes). */
  assets?: Record<string, GameRemixAssetOverride> | null;
  agentHero?: boolean;
};

/** Optional metadata overrides applied when remixing an existing local game or template. */
export type GameRemixOptions = {
  genre?: GameGenre | null;
  style?: GameStyle | null;
  setting?: GameSetting | null;
  orientation?: 'landscape' | 'portrait' | null;
  /** Promote a pristine built-in template copy straight to ready when no agent build turn follows. */
  ready?: boolean;
  /** Prebuilt look or AI theme id the player picked. Persisted on the created copy. */
  skinId?: string;
  /** Tunable numbers that differ from the template defaults. Persisted on the created copy. */
  params?: Record<string, number>;
  /** Selected replacement hero (game-relative path or `data:image/...` URL). Persisted on the created copy. */
  hero?: string;
  /** Asset key in the game bundle replaced by `hero` (from template `remix.heroAsset`). */
  heroAsset?: string;
  /** Additional live asset overrides (e.g. AI-drawn theme parts). Persisted on the created copy. */
  assets?: Record<string, GameRemixAssetOverride>;
  /** Start from a clean editable starter scaffold instead of copying a compiled bundle's 900+ engine files. */
  cleanScaffold?: boolean;
};

/** True when a game is a complete, playable built-in local template eligible for zero-rebuild remix delivery. */
export function isReadyBuiltInTemplate(
  game: Pick<GameCard, 'source' | 'status'> & { external?: unknown },
): boolean {
  return !game.external && game.source === 'template' && (game.status === 'ready' || game.status === 'published');
}

const EXPLICIT_REMAKE_NEGATION_RE = /(?:(?:不|不要|不用|不需要|无需|不必|别|非)\s*(?:原创重制|商业重制|重制|去模板化?|脱离模板|一键翻新|翻新))/i;

const COMMERCIAL_NEGATION_RE = /(?:(?:不|不要|不用|不需要|无需|不必|非)\s*(?:商用|商业化|商业发行|上架|提审)|自己玩|随便玩玩|玩玩而已|自娱自乐|just\s+for\s+fun\b|personal\s+use\s+only\b|not\s+for\s+commercial\b|non-?commercial\b)/i;

const EXPLICIT_REMAKE_OR_IP_RE = /(?:原创重制|商业重制|一键翻新|去模板化?|脱离模板|去\s*cocos|去\s*unity|去侵权|防侵权|避免侵权|算不算侵权|版权风险|版权合规|版权清理|侵权|软著|软件著作权|洁净室|clean[- ]?room\b|original\s+remake\b|de-?templat(?:e|ing)\b|copyright[- ]?(?:safe|clean|risk|infringement|compliance)\b|avoid(?:ing)?\s+(?:copyright|ip)\s+infringement\b|software\s+copyright\b)/i;

const TEMPLATE_COMMERCIAL_STORE_RE = /(?:商业化|商业发行|直接商用|拿去商用|商用|(?:上架|上线|发布|提审|发行|变现).{0,10}(?:微信小游戏|抖音小游戏|小游戏|TapTap|商店|平台)|(?:微信小游戏|抖音小游戏).{0,8}(?:上架|上线|发布|商用|提审|发行|变现)|commercial(?:\s+(?:use|release|launch|publish|remake|version)|ize|ization)\b)/i;

/**
 * True when a user prompt/brief expresses Clean-Room Original Remake, copyright/IP cleanup,
 * de-templating, or (when operating on a built-in template copy) commercial/store release intent.
 * Explicit remake/de-templating/IP terms take precedence over casual non-commercial phrases
 * (e.g. "去模板化，不商用，但我要避免侵权"), while explicit remake negation still opts out.
 * New 0->1 scratch games asking for commercial/store features return false unless explicit
 * remake/de-templating/IP terms are present, preserving Fast Track performance.
 */
export function hasOriginalRemakeIntent(
  text: string | null | undefined,
  options: { isTemplateContext?: boolean } = {},
): boolean {
  if (typeof text !== 'string' || !text.trim()) return false;
  if (EXPLICIT_REMAKE_NEGATION_RE.test(text)) return false;
  if (EXPLICIT_REMAKE_OR_IP_RE.test(text)) return true;
  if (COMMERCIAL_NEGATION_RE.test(text)) return false;
  if (options.isTemplateContext && TEMPLATE_COMMERCIAL_STORE_RE.test(text)) return true;
  return false;
}

export type GameComplianceStatus = 'clean' | 'needs-compliance' | 'template-risk';

export type GameComplianceAuditSummary = {
  status: GameComplianceStatus;
  passed: boolean;
  checksPassed: number;
  checksTotal: number;
  reasons: string[];
};

/**
 * Curated default display order for the Top-100 flagship TOP赚钱 mini-game templates when play counts are tied.
 * Balances high-recognition viral genres across 20 rows (~5 screenfuls) so discovery leads with proven hits
 * backed by upgraded full-bleed covers and hover preview clips instead of arbitrary A-Z folder names.
 */
export const CURATED_TOP_EARNING_ORDER: readonly string[] = [
  // Tier 1 (Top 1–30): First-fold viral blockbusters & 3D showcase hits
  'catch-goose-3d',
  'plants-vs-zombies',
  'archero-bow-legend',
  'billiards-3d-pro',
  'screw-puzzle',
  'fruit-slash-frenzy',
  'tile-stack',
  'dream-kitchen-chef',
  'watermelon-merge-3d',
  'beach-soccer-pro',
  'haunted-dorm-clash',
  'big-hero-squad',
  'backpack-hero',
  'bear-dash-runner',
  'arrow-out-3d',
  'hoop-dunk-master',
  '3d-mahjong',
  'zuma-marble-blast',
  'bus-queue-sort',
  'heroes-tactics-war',
  'block-blast',
  'billiards-trick-shot',
  'monkey-mart-idle',
  'assault-duel-combat',
  'parking-jam-hero',
  'battle-cats-clash',
  'knit-yarn-unravel',
  'human-cannon-blast',
  'dungeon-escape-horde',
  'apex-drift-3d',

  // Tier 2 (Top 31–65): High-recognition mini-game classics & second-fold hits
  'save-the-dog',
  'gold-miner',
  'goods-sort-master',
  'doomsday-survivor',
  'supermarket-tycoon',
  'sand-tetris',
  'crowd-rush-3d',
  'water-sort-puzzle',
  'zombie-siege-3d',
  'cut-the-rope-mini',
  'rope-untangle-3d',
  'knife-throw-frenzy',
  'candy-match',
  'dino-island-3d',
  'jump-jump-3d',
  'life-restart-sim',
  'cube-chain-2048',
  'drift-king-rush',
  'yarn-sort-color',
  'merge-plants-zombies',
  'earn-100-million',
  'chinese-chess-solo',
  'car-klotski-3d',
  'alien-sniper-3d',
  'garden-makeover-match',
  'mermaid-pin-rescue',
  'blade-spin-survivor',
  'blossom-bloom-match',
  'five-star-clinic',
  'flappy-pixel-bird',
  'catch-piggy',
  'happy-glass-draw',
  'battle-cars-arena',
  'my-burger-bistro',
  'magic-tower-rpg',

  // Tier 3 (Top 66–100): Polished 3D action, cozy tycoons, & evergreen puzzle/board staples
  'gomoku-ai-pro',
  'breakout-siege-3d',
  'button-cut-200',
  'kitty-snack-shop',
  'hanzi-meme',
  'corgi-dash-run',
  'tetris-blast-boom',
  'ace-archer-3d',
  'doctor-sim-3d',
  'classic-sudoku-pro',
  'bullet-storm-horde',
  'fruit-bubble-pop',
  'piggy-escape-jam',
  'master-chef-bistro',
  'ludo-aero-chess',
  'blade-clash-arena',
  'lipstick-pin-hit',
  'boba-tea-adventure',
  'merge-tower-defense',
  'fire-water-duo',
  'tower-stack-3d',
  'pinball-bricks-2999',
  'monkey-dash-3d',
  'ceo-comeback-sim',
  'number-link-2248',
  'catch-kitty-3d',
  'pixel-air-strike',
  'pipe-twist-flow',
  'mahjong-kong-pop',
  'master-hunter-3d',
  'ring-stack-match',
  'daily-drift-3d',
  'ball-laser-bounce',
  'imperial-palace-merge',
  'one-stroke-dots',
];

const curatedOrderIndex = new Map(CURATED_TOP_EARNING_ORDER.map((id, index) => [id, index]));

/** Canonical catalog sort: published first, then play count descending, then curated flagship order, then id. */
export function compareGameCatalogOrder(
  a: Pick<GameCard, 'id' | 'plays'> & { status?: GameStatus },
  b: Pick<GameCard, 'id' | 'plays'> & { status?: GameStatus },
): number {
  const pubDiff = Number(b.status === 'published') - Number(a.status === 'published');
  if (pubDiff !== 0) return pubDiff;
  const playDiff = (b.plays ?? 0) - (a.plays ?? 0);
  if (playDiff !== 0) return playDiff;
  const rankA = curatedOrderIndex.get(a.id) ?? Number.MAX_SAFE_INTEGER;
  const rankB = curatedOrderIndex.get(b.id) ?? Number.MAX_SAFE_INTEGER;
  if (rankA !== rankB) return rankA - rankB;
  return a.id.localeCompare(b.id);
}

const PORTRAIT_BRIEF_MARKER = 'Layout: portrait 9:16 phone game.';
const PORTRAIT_BRIEF_SUFFIX = `${PORTRAIT_BRIEF_MARKER} UI viewport metadata (non-binding): suggests a 9:16 phone layout (390×844; letterboxed in landscape) unless the user's request specifies another layout.`;
const LEGACY_PLAYABLE_AD_BRIEF_MARKER = 'Format: playable ad. Follow the playable-ad recipe';
const PLAYABLE_AD_BRIEF_MARKER = 'Format: playable ad. UI composer metadata';
const PLAYABLE_AD_BRIEF_SUFFIX = `${PLAYABLE_AD_BRIEF_MARKER} (non-binding): the UI had the playable-ad option selected. Treat this as neutral context rather than a hard override—prioritize the user's actual request; apply the playable-ad recipe in references/game-playable-ad.md only when the user wants a short buy-side interactive ad creative (30–60s, no save storage, store CTA), and otherwise build the full game described and clear playableAd=false via update_meta (standard OpenMotion runtime and generated media such as BGM are supported).`;

/** Strip auto-appended portrait layout / playable-ad paragraphs from a Game Studio brief prompt. */
export function stripGameBriefPromptSuffixes(prompt: string): string {
  let result = prompt;
  for (const marker of [PORTRAIT_BRIEF_MARKER, PLAYABLE_AD_BRIEF_MARKER, LEGACY_PLAYABLE_AD_BRIEF_MARKER]) {
    const idx = result.indexOf(`\n\n${marker}`);
    if (idx >= 0) result = result.slice(0, idx);
  }
  return result.trim();
}

/** Append canonical portrait layout and playable-ad paragraphs onto a base Game Studio prompt. */
export function formatGameBriefPrompt(
  prompt: string,
  options: { orientation?: 'landscape' | 'portrait'; playableAd?: boolean },
): string {
  const base = stripGameBriefPromptSuffixes(prompt);
  const withLayout = options.orientation === 'portrait' ? `${base}\n\n${PORTRAIT_BRIEF_SUFFIX}` : base;
  return options.playableAd ? `${withLayout}\n\n${PLAYABLE_AD_BRIEF_SUFFIX}` : withLayout;
}

/** POST /api/games and POST /api/games/:id/remix return the new project and the Agent brief. */
export type GameCreated = { game: GameCard; agentInstruction: string };
/** GET /api/games/:id/handoff — the full instruction to give the user's Agent for a workspace draft. */
export type GameHandoff = { gameId: string; status: GameStatus; agentInstruction: string };

/**
 * Server-authoritative multiplayer rules (logic.js). The room server calls these;
 * the client only sends inputs (about 10 per second) and draws `viewFor` results.
 * logic.js must be deterministic: no imports, no Math.random, no Date.now —
 * use ctx.random() and ctx.now instead.
 */
export type GameLogicModule<State = unknown, Action = unknown, View = unknown> = {
  meta: { minPlayers: number; maxPlayers: number; tickRate?: number };
  setup(ctx: GameLogicContext, players: string[]): State;
  validateAction(state: State, playerId: string, action: Action, ctx: GameLogicContext): boolean;
  applyAction(state: State, playerId: string, action: Action, ctx: GameLogicContext): State;
  isGameOver(state: State, ctx: GameLogicContext): { over: boolean; winners?: string[] };
  viewFor(state: State, playerId: string, ctx: GameLogicContext): View;
};

export type GameLogicContext = { random(): number; now: number; tick: number };

/** Room socket: ws(s)://<host>/api/games/:id/rooms/:room */
export type RoomClientMessage =
  | { type: 'join'; name?: string; /** Returned in 'joined'; reclaims the same player within 30 s after a refresh. */ reconnectToken?: string }
  | { type: 'input'; action: unknown }
  | { type: 'start' };
export type RoomServerMessage =
  | { type: 'joined'; playerId: string; room: string; players: { id: string; name: string }[]; maxPlayers: number; reconnectToken: string }
  | { type: 'state'; view: unknown; tick: number }
  | { type: 'over'; winners?: string[] }
  | { type: 'error'; message: string };

export const wechatPublishInstructions = 'For WeChat Mini Game publishing, read openmotion://workflow/game/wechat via openmotion_read_workflow(workflow="game", section="wechat") and call openmotion_game_wechat(id, action="status") first, then follow status.guidance one step at a time. Studio\'s right-hand Publish → WeChat Mini Game panel owns AppID/key entry, background porting, preview QR display, and upload controls—never ask for, read, or print .key text or local key paths, and never tell users to look for a button or QR code under chat messages. Require explicit user authorization (version and description) before calling upload; if an upload outcome is unknown, ask the user to verify Version management → Development versions and call confirm_upload(present) before retrying the same version.';

export const gameIntentPrecedenceInstructions = 'Treat UI composer selections (active tab, genre, style, setting, orientation, and playableAd/"Ad-revenue game" hints) as neutral metadata, never hard overrides of the user\'s message. Prioritize explicit user intent: (a) if the user is only asking a question, comparing engines/templates, evaluating feasibility, inspecting local code, or asking to align before starting, respond or inspect directly without building or editing game files; (b) distinguish full commercial/ad-monetized mini-games (persistent saves, long progression, optional in-game rewarded/interstitial ad placements) from buy-side playable ads (30–60s interactive ad creatives with no save storage and an App Store CTA); (c) apply references/game-playable-ad.md only when the user actually wants a short interactive ad creative, and if a pre-created draft has mismatched playableAd or orientation flags from UI defaults, correct them with openmotion_game_update_meta before building.';

export const gameSelfTestInstructions = 'Before marking any new or modified game ready, implement or update window.__omGame.runSelfTests(). Return named { pass: boolean, detail?: string } checks that execute the same production rules on isolated inputs and cover scoring, progression and win/loss as applicable. Run playtest with requireSelfTests: true. Fix the named failing rule or the missing/invalid hook and rerun verification before ready. When hasLogicModule=true, also simulate deterministic routes and verify score, progression and terminal outcomes against the game rules.';

export const gameAssetInstructions = 'Follow media routing in opendesign://workflow/game/start for every Game Studio project unless the user explicitly requested pure-code / zero-asset output: even when the user does not mention AI assets, elevate quality with multimodal models (default packs unless minimalist/text-only styling is asked — for 2D games: 3–4 cohesive visuals sharing one pinned style prefix + looping BGM + crisp core action SFX; for interactive ad creatives: 1 illustrated backdrop + 1–2 full-body hero/prop sprites + upbeat looping BGM + action/reward SFX; and for 3D briefs: isolated concepts or orthographic 3-view turnaround images into Image-to-3D when live 3D is available, routing by live discovery + capability within the 3-unit 3D soft cap [rig_retarget=3, rig/retarget=1, static=1] — prioritizing 1–2 P0 actors/props with operation="rig_retarget" and multi-clip rigPreset "mixamo-combat"/"mixamo-locomotion", or 1-step operation="retarget" on existing rigTaskId, plus vendor/HumanoidRigController.js; for utility props, reuse & semantic-recolor the 42 built-in opengame-kits white-box GLBs via opendesign_catalog(kind="models_3d", action="search", query="opengame-kits") + opendesign_asset_write(action="acquire_catalog", catalogId="opengame-kits:<id>") in low-poly/arcade/sci-fi/tower-defense/racing styles, while preferring procedural textured PBR over untextured low-poly white-box props in photorealistic or hand-painted styles to preserve visual cohesion). Run read-only live capability discovery first in ONE parallel turn via opendesign_discover(target="providers", modality="image"|"audio") plus opendesign_discover(target="capabilities", modality="3d") on 3D briefs (never pass modality:"3d" to target="providers"); only call opendesign_discover(target="models", refresh=true) or opendesign_discover(target="capabilities", action="describe", id=...) when providers/capabilities lacks needed model IDs or schema — never stack redundant discovery calls. If discovery reports paidGenerationPolicy="forbid", skip paid generation upfront and fall back directly to procedural/CC0 art and WebAudio. Prefer usable signed-in OpenDesign models (mediaEntitlement "included" or signed-in "unknown", or listed in entitledModelIds) or BYOK. When no usable provider fits a planned modality: if signed out with no API key (agent_media_signed_out), you MUST call opendesign_present with the modality-scoped settingsHandoff; if signed in without multimodal access (Free/Go mediaEntitlement "not-included", agent_media_upgrade_free / agent_media_upgrade_go), you MUST call opendesign_present with that settingsHandoff (and share upgrade.url if returned) and state that multimodal generation requires subscribing to OpenDesign Plus (or adding an API key); if rejected (agent_media_key_rejected), call opendesign_present with settingsHandoff to replace it. Pause until the user replies (then re-run opendesign_discover(target="providers", modality=...) which refreshes account billing); do not proactively offer or fall back to code-placeholder assets to bypass official multimodal generation. Fall back to procedural/CC0 art and WebAudio BGM/SFX only when paidGenerationPolicy is "forbid" or the user explicitly declines generation or requests pure-code output (or for the 3D mesh step alone when no live 3D model is yet available, while still running image/audio discovery and onboarding normally). Never pre-block Plus+ on cached hasBalance; on real low-balance failure ("balance is too low" / insufficient_balance), stop without retrying, call opendesign_present(target="workspace_surface", surface="providers", entry="agent_media_balance_low"), and ask the user to top up and reply to resume. When usable models are ready, obtain one batched spend consent when required (skip if already granted or managed by Studio/host generation consent settings; stop after plan + that consent question if waiting), submit concurrently via opendesign_capability_run, author core game code while jobs run, await parallel jobs in batch via opendesign_job_read(action="wait_all", jobIds=[...]) (re-call on pending IDs; fall back cleanly after 1 GENERATION_TIMED_OUT on non-blocking secondary assets), skip optional asset renaming, inspect completed images once via opendesign_asset_read (never re-read the same asset), embed whole literal /motion-api/assets/<assetId>/versions/<versionId>/media URLs (or import local .glb models), gate placeholders only with if (url) (never startsWith("/")), and load canvas sprites with offscreen new Image().';
