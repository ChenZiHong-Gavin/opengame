/**
 * Game Studio contract shared by Studio (studio/src/motion/game) and the local
 * service (game-projects.ts, mounted at /api/games/).
 *
 * Flow: pick genre / style / setting → one-line single-player brief → the Agent
 * interviews, fixes a style formula, writes the game and validates it → the game
 * is published to the local game market where anyone can play it and remix it.
 */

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
  /** Community games open on the creator's own site and cannot be remixed here. */
  external?: { url: string; author: string; postUrl: string; model: string; embeddable: boolean };
  remixOf: string | null;
  controls: string;
  /** Optional per-locale title, description and controls shipped with the game (e.g. { 'zh-CN': { title, description } }). */
  i18n?: Record<string, { title?: string; description?: string; controls?: string }>;
  /** Optional featured curation tags (e.g. "TOP赚钱") exposed as visible card badges and market filters. */
  tags?: string[];
  /** Latest trailer job for this game, if one was started. */
  trailer?: GameTrailer;
  /** Cached cloud share play summary for owner-created games, when published. */
  shareStats?: {
    status: 'published' | 'stopped';
    plays: number;
    uniquePlayers: number;
  };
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

/** Optional metadata overrides applied when remixing an existing local game or template. */
export type GameRemixOptions = {
  genre?: GameGenre | null;
  style?: GameStyle | null;
  setting?: GameSetting | null;
  orientation?: 'landscape' | 'portrait' | null;
  /** Promote a pristine built-in template copy straight to ready when no agent build turn follows. */
  ready?: boolean;
};

/** True when a game is a complete, playable built-in local template eligible for zero-rebuild remix delivery. */
export function isReadyBuiltInTemplate(
  game: Pick<GameCard, 'source' | 'status'> & { external?: unknown },
): boolean {
  return !game.external && game.source === 'template' && (game.status === 'ready' || game.status === 'published');
}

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

export const gameAssetInstructions = 'Follow openmotion-media routing in openmotion://workflow/game/start for every Game Studio project unless the user explicitly requested pure-code / zero-asset output: even when the user does not mention AI assets, elevate quality with multimodal models (default packs unless minimalist/text-only styling is asked — for 2D games: 3–4 cohesive visuals sharing one pinned style prefix + looping BGM + crisp core action SFX; for interactive ad creatives: 1 illustrated backdrop + 1–2 full-body hero/prop sprites + upbeat looping BGM + action/reward SFX; and for 3D briefs: isolated concepts or orthographic 3-view turnaround images into Image-to-3D when live 3D is available — prioritizing 1–2 P0 actors/props with operation="rig_retarget" and multi-clip rigPreset "mixamo-combat"/"mixamo-locomotion", or 1-step operation="retarget" on existing rigTaskId, plus vendor/HumanoidRigController.js). Run read-only live capability discovery first in ONE parallel turn via openmotion_media_use(action="inspect", modality="image"|"audio") plus openmotion_capability_discover(action="list", modality="3d") on 3D briefs (never pass modality:"3d" to openmotion_media_use); only call models(refresh:true) or openmotion_capability_discover(action="describe", capabilityId=...) when inspect/list lacks needed model IDs or schema — never stack redundant inspect/models/reference/asset_models/discover calls. Prefer usable signed-in OpenDesign models (mediaEntitlement "included" or signed-in "unknown", or listed in entitledModelIds) or BYOK. When no usable provider fits a planned modality: if signed out with no API key (agent_media_signed_out), you MUST call openmotion_open_preview with the modality-scoped settingsHandoff; if signed in without multimodal access (Free/Go mediaEntitlement "not-included", agent_media_upgrade_free / agent_media_upgrade_go), you MUST call openmotion_open_preview with that settingsHandoff (and share upgrade.url if returned) and state that multimodal generation requires subscribing to OpenDesign Plus (or adding an API key); if rejected (agent_media_key_rejected), call openmotion_open_preview with settingsHandoff to replace it. Pause until the user replies (then re-run openmotion_media_use(action="inspect", modality=...) which refreshes account billing); do not proactively offer or fall back to code-placeholder assets to bypass official multimodal generation. Fall back to procedural/CC0 art and WebAudio BGM/SFX only when the user explicitly declines generation or requests pure-code output (or for the 3D mesh step alone when no live 3D model is yet available, while still running image/audio discovery and onboarding normally). Never pre-block Plus+ on cached hasBalance; on real low-balance failure ("balance is too low" / insufficient_balance), stop without retrying, call openmotion_open_preview(target="providers", entry="agent_media_balance_low"), and ask the user to top up and reply to resume. When usable models are ready, obtain one batched spend consent when required (skip if already granted or managed by Studio/host generation consent settings; stop after plan + that consent question if waiting), submit concurrently via openmotion_capability_run or openmotion_assets_use(action="generate"), author core game code while jobs run, skip optional manage renaming, inspect completed images once via batch read (never re-read the same asset), embed whole literal /motion-api/assets/<assetId>/versions/<versionId>/media URLs (or import local .glb models), gate placeholders only with if (url) (never startsWith("/")), and load canvas sprites with offscreen new Image().';
