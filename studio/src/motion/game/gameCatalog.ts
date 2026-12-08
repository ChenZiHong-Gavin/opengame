import { compareGameCatalogOrder, gameGenreLabels, gameGenres, gameSettings, gameStyles, isListedGameTemplate, type GameBrief, type GameCard, type GameCatalog, type GameCreated, type GameGenre, type GameRemixOptions, type GameRemixStateInput, type GameSetting, type GameStyle, type GameTrailer, type GameHandoff } from '../../../../shared/game-contract';
import { buildCommunityGameCard, COMMUNITY_GAME_BRIEFS, COMMUNITY_MORE_GAMES, CURATED_COMMUNITY_SHOWCASE, type CommunityShowcaseEntry } from '../../../../shared/community-games';
import { motionApi } from '../useWorkspace';
import { injectGameAudioBridgeText } from './gameAudioPref';
import { isLocalGamePreviewUrl } from '../../../../shared/local-game-preview';

export const genreLabels: Record<GameGenre, string> = gameGenreLabels;
export const styleLabels: Record<GameStyle, string> = { pixel: 'Pixel art', minimal: 'Minimalist', ascii: 'ASCII art', voxel: 'Voxel', anime: 'Anime', '3d': '3D' };
export const settingLabels: Record<GameSetting, string> = { medieval: 'Medieval', cyberpunk: 'Cyberpunk', retro: 'Retro', modern: 'Modern', space: 'Outer space', fantasy: 'Fantasy' };
/** Descriptions of the scenes shown in the world setting picker. */
export const worldSettingLabels: Record<GameSetting, string> = {
  medieval: 'Medieval castle',
  cyberpunk: 'Cyberpunk city',
  retro: 'Retro arcade',
  modern: 'Modern city',
  space: 'Deep space',
  fantasy: 'Enchanted forest',
};
/** Example briefs for each genre and the generic game input placeholder. */
export const genrePlaceholders: Record<GameGenre | 'none', string> = {
  none: 'Describe the game you want to make',
  shooter: 'A wave shooter where you defend a space station',
  platformer: 'A pixel platformer with a boss fight at the end',
  story: 'A branching mystery told through letters',
  casual: 'A one-tap game you can play with one thumb',
  racing: 'A night-time street race with drifting',
  horror: 'A dark maze where something follows your torch',
  strategy: 'A tower defense game where you place turrets to stop enemy waves',
};

/** The brief sent to the Agent: chosen options first, then the user's words. */
export function composeBrief({ prompt, genre, style, setting, multiplayer }: GameBrief) {
  const parts = [style && `${styleLabels[style]} style`, multiplayer && 'with multiplayer', genre && genreLabels[genre], setting && `${settingLabels[setting]} setting`].filter(Boolean);
  return [parts.join(', '), prompt.trim()].filter(Boolean).join('. ');
}

// Bundled templates keep Explore usable while the local service is starting or older than this Studio.
const bundledMeta = import.meta.glob('../../../../templates/games/*/game.json', { eager: true, import: 'default' }) as Record<string, Omit<GameCard, 'playUrl' | 'cover' | 'reaction' | 'favorite' | 'source' | 'remixOf'> & { cover: string }>;
const bundledPages = import.meta.glob('../../../../templates/games/*/index.html', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const folder = (path: string) => path.split('/').slice(-2, -1)[0];


// Original browser games shared publicly by their creators. They open on the creator's page and are not
// copied into OpenMotion; covers are frames from the creators' own posts, credited on each card.
const communityCovers = import.meta.glob('./community/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const communityCard = (item: CommunityShowcaseEntry): GameCard =>
  buildCommunityGameCard(item, communityCovers[`./community/${item.id}.jpg`] ?? null);
export const communityGames: GameCard[] = CURATED_COMMUNITY_SHOWCASE.map(communityCard);

// More viral games collected from social media (shared/community-more-games.json), merged by view count after the curated six.
const genreIds = new Set<string>(gameGenres);
const moreViews = new Map<string, number>(
  CURATED_COMMUNITY_SHOWCASE.map(item => ['community-' + item.id, item.views?.value ?? 0]),
);
for (const item of [...COMMUNITY_MORE_GAMES].filter(item => item.url && genreIds.has(item.genre)).sort((a, b) => (b.views?.value ?? 0) - (a.views?.value ?? 0))) {
  if (communityGames.some(game => game.id === 'community-' + item.id)) continue;
  const game = communityCard(item);
  communityGames.push(game);
  moreViews.set(game.id, item.views?.value ?? 0);
}
/** A game the market lists: published and not one of the user's own games. Shared by the template grid and the leaderboards. */
export const isMarketGame = (game: Pick<GameCard, 'source' | 'status'>) => game.source !== 'mine' && game.status === 'published';

/** Views on each social-media game's original X post (2026-11-20), read by the leaderboards. */
export const communityPostViews: ReadonlyMap<string, number> = moreViews;
// One ranking for every social-media game: views on the creator's original X post (2026-11-20).
communityGames.sort((a, b) => (moreViews.get(b.id) ?? 0) - (moreViews.get(a.id) ?? 0));
// Only games that play inside OpenMotion are listed; ones that run solely on the creator's site are left out for now.
for (let index = communityGames.length - 1; index >= 0; index--) if (!communityGames[index].external?.embeddable) communityGames.splice(index, 1);

/** 做同款 for a community game: an original game built from a detailed brief (goal, controls, rules, art, assets, acceptance), never a copy. */
export function communityRemixPrompt(game: GameCard) {
  const brief = COMMUNITY_GAME_BRIEFS[game.id.replace(/^community-/, '')];
  const lead = `Make an original game in the spirit of "${game.title}". Use original characters, names, story and art; do not copy its code or assets.`;
  return brief ? `${lead}\nFollow this brief, including every acceptance check:\n${JSON.stringify(brief, null, 2)}` : `${lead} ${game.description}`;
}

/** Agent instructions are returned once at creation; keep them so a draft or failed game can be handed over again. */
const instructionKey = 'om-game-instructions';
export function rememberInstruction(id: string, instruction: string) {
  try { const all = JSON.parse(localStorage.getItem(instructionKey) || '{}'); all[id] = instruction; localStorage.setItem(instructionKey, JSON.stringify(all)); } catch { /* storage may be unavailable */ }
}
export function storedInstruction(id: string): string | null {
  try { return JSON.parse(localStorage.getItem(instructionKey) || '{}')[id] ?? null; } catch { return null; }
}

/** Links that only open on this computer must not be presented as shareable. */
export const isLocalOnly = (url: string) => url.startsWith('blob:') || isLocalGamePreviewUrl(url)
  || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/)/.test(new URL(url, location.href).href);

// Covers and figures for the genre, style and setting pickers.
const optionArt = import.meta.glob('./art/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const art = (name: string) => optionArt[`./art/${name}.webp`] ?? null;
export const genreCovers = Object.fromEntries(gameGenres.map(genre => [genre, art('genre-' + genre)])) as Record<GameGenre, string | null>;
// See art/SOURCES.md for the generated genre figures and their provenance.
export const genreFigures = Object.fromEntries(gameGenres.map(genre => [genre, art('genre-figure-' + genre)])) as Record<GameGenre, string | null>;
export const styleCovers = Object.fromEntries(gameStyles.map(style => [style, art('style-' + style)])) as Record<GameStyle, string | null>;
export const settingCovers = Object.fromEntries(gameSettings.map(setting => [setting, art('setting-' + setting)])) as Record<GameSetting, string | null>;

// Template covers and assets stay in the template folder and are served by the local game service, so they
// are not bundled twice. Without the service (the only time this list is shown), a card uses its genre artwork.
export const bundledGames: GameCard[] = Object.entries(bundledMeta)
  .map(([path, meta]): GameCard => {
    const id = folder(path);
    return { ...meta, id, cover: genreCovers[meta.genre] ?? null, playUrl: `bundled:${id}`, reaction: 0, favorite: false, source: 'template', remixOf: null };
  })
  .filter(game => isListedGameTemplate(game.id))
  .sort(compareGameCatalogOrder);

/** A bundled page that loads sibling files (./assets/..., ./src/..., ./app.part0.js) cannot run from a blob URL. */
export const needsGameService = (html: string) => /["'(]\.?\/?(?:assets|src)\/|["']\.\/[^"']+\.(?:js|css|json|wasm)\b|<(?:script|link)\b[^>]+(?:src|href)=["'](?!https?:|data:|blob:|#)/i.test(html);

export function isIsolatedGameFrame(url: string | null): boolean {
  return Boolean(url && isLocalGamePreviewUrl(url) && new URL(url).origin !== window.location.origin);
}

const previewOriginCache = new Map<string, string | null>();
const previewOriginPending = new Map<string, Promise<string | null>>();
const previewWarmSent = new Set<string>();

function applyPreviewOrigin(originHref: string | null, path: string): string {
  if (originHref && isIsolatedGameFrame(originHref)) {
    const preview = new URL(originHref);
    const original = new URL(path, window.location.href);
    preview.search = original.search;
    preview.hash = original.hash;
    return preview.href;
  }
  return path;
}

function sendPreviewWarmPing(id: string): void {
  if (!id || previewWarmSent.has(id)) return;
  previewWarmSent.add(id);
  void motionApi<{ url: string | null }>(`/games/${encodeURIComponent(id)}/preview-url?warm=1`)
    .catch(() => {
      previewWarmSent.delete(id);
    });
}

function fetchPreviewOrigin(id: string, warm = false): Promise<string | null> {
  if (previewOriginCache.has(id)) {
    if (warm && !previewWarmSent.has(id)) sendPreviewWarmPing(id);
    return Promise.resolve(previewOriginCache.get(id) ?? null);
  }
  const existing = previewOriginPending.get(id);
  if (existing) {
    if (warm && !previewWarmSent.has(id)) sendPreviewWarmPing(id);
    return existing;
  }
  if (warm) previewWarmSent.add(id);
  const query = warm ? '?warm=1' : '';
  const pending = motionApi<{ url: string | null }>(`/games/${encodeURIComponent(id)}/preview-url${query}`)
    .then(({ url }) => {
      const resolved = url && isIsolatedGameFrame(url) ? url : null;
      previewOriginCache.set(id, resolved);
      previewOriginPending.delete(id);
      return resolved;
    })
    .catch(() => {
      if (warm) previewWarmSent.delete(id);
      previewOriginPending.delete(id);
      return null;
    });
  previewOriginPending.set(id, pending);
  return pending;
}

export function getCachedGameFrameUrl(id: string, path: string): string | null {
  if (!previewOriginCache.has(id)) return null;
  return applyPreviewOrigin(previewOriginCache.get(id) ?? null, path);
}

export function prefetchGameFrameUrl(id: string, options?: { warm?: boolean }): void {
  if (!id) return;
  const warm = Boolean(options?.warm);
  if (warm) {
    if (previewOriginCache.has(id) && previewWarmSent.has(id)) return;
    void fetchPreviewOrigin(id, true);
    return;
  }
  if (previewOriginCache.has(id) || previewOriginPending.has(id)) return;
  void fetchPreviewOrigin(id, false);
}

export async function resolveGameFrameUrl(id: string, path: string) {
  try {
    const originHref = await fetchPreviewOrigin(id);
    return applyPreviewOrigin(originHref, path);
  } catch { /* Older or offline Studio servers still have the default sandbox. */ }
  return path;
}

export type GameLoadPhase =
  | 'idle'
  | 'cached'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'ready'
  | 'failed';

export interface GameLoadStatus {
  id: string;
  phase: GameLoadPhase;
  downloadedBytes: number;
  totalBytes: number;
  bytesPerSec: number;
  attempt: number;
  cached: boolean;
  error?: string;
}

/** Read current hosted bundle download/extraction progress without triggering a download. */
export async function fetchGameLoadStatus(id: string): Promise<GameLoadStatus | null> {
  if (!id) return null;
  try {
    const response = await fetch(`/motion-api/games/${encodeURIComponent(id)}/load-status`, {
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const data = (await response.json()) as Partial<GameLoadStatus> | null;
    if (!data || typeof data.phase !== 'string') return null;
    return {
      id: typeof data.id === 'string' ? data.id : id,
      phase: data.phase,
      downloadedBytes: Number(data.downloadedBytes) || 0,
      totalBytes: Number(data.totalBytes) || 0,
      bytesPerSec: Number(data.bytesPerSec) || 0,
      attempt: Number(data.attempt) || 0,
      cached: Boolean(data.cached),
      ...(typeof data.error === 'string' ? { error: data.error } : {}),
    };
  } catch {
    return null;
  }
}

/** Abort and reset any in-progress or failed bundle download so a user retry starts clean. */
export async function resetGameLoad(id: string): Promise<void> {
  if (!id) return;
  try {
    await fetch(`/motion-api/games/${encodeURIComponent(id)}/load-reset`, { method: 'POST' });
  } catch {
    /* Ignore transient reset failures when retrying locally. */
  }
}

/** Resolve a playable URL. Service URLs go through the Studio proxy; bundled pages become blob URLs. */
export async function playableUrl(game: GameCard) {
  if (game.external) return game.external.url;
  if (game.playUrl.startsWith('bundled:')) {
    const load = Object.entries(bundledPages).find(([path]) => folder(path) === game.id)?.[1];
    if (!load) throw new Error('Start the local game service to play this template.');
    const html = await load();
    if (needsGameService(html)) throw new Error('Start the local game service to play this template.');
    return URL.createObjectURL(new Blob([injectGameAudioBridgeText(html)], { type: 'text/html' }));
  }
  const path = game.playUrl.replace(/^\/api\//, '/motion-api/');
  return game.source === 'template' && !game.multiplayer ? resolveGameFrameUrl(game.id, path) : path;
}

/** The game's entry HTML, shown in the project view's code tab. */
export async function gameSource(game: GameCard) {
  if (game.playUrl.startsWith('bundled:')) {
    const load = Object.entries(bundledPages).find(([path]) => folder(path) === game.id)?.[1];
    return load ? load() : '';
  }
  const response = await fetch(game.playUrl.replace(/^\/api\//, '/motion-api/'));
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}

// A relative cover is a file inside the game folder, served next to the game.
export const coverUrl = (game: Pick<GameCard, 'id' | 'cover'>) => game.cover && !game.cover.startsWith('/') && !/^(blob|data|https?):/.test(game.cover)
  ?`/motion-api/games/${encodeURIComponent(game.id)}/play/${game.cover}` : game.cover?.replace(/^\/api\//, '/motion-api/') ?? null;

const json = (body: unknown, method: 'POST' | 'PUT' = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

let inflightGameCatalog: Promise<GameCatalog> | null = null;

export const gameApi = {
  catalog: async () => {
    if (inflightGameCatalog) return inflightGameCatalog;
    const run = (async () => {
      const catalog = await motionApi<GameCatalog>('/games');
      return { ...catalog, games: catalog.games.filter(game => game.source !== 'template' || isListedGameTemplate(game.id)) };
    })();
    inflightGameCatalog = run;
    return run.finally(() => {
      if (inflightGameCatalog === run) inflightGameCatalog = null;
    });
  },
  create: (brief: GameBrief) => motionApi<GameCreated>('/games', json(brief)),
  delete: (id: string) => motionApi<{ deleted: boolean; id: string }>(`/games/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  remix: (id: string, overrides?: GameRemixOptions) => motionApi<GameCreated>(`/games/${encodeURIComponent(id)}/remix`, json(overrides ?? {})),
  saveRemixState: (id: string, state: GameRemixStateInput) => motionApi<GameCard>(`/games/${encodeURIComponent(id)}/remix-state`, json(state, 'PUT')),
  play: (id: string) => motionApi<GameCard>(`/games/${encodeURIComponent(id)}/play`, json({})),
  react: (id: string, value: -1 | 0 | 1) => motionApi<GameCard>(`/games/${encodeURIComponent(id)}/reaction`, json({ value })),
  favorite: (id: string, favorite: boolean) => motionApi<GameCard>(`/games/${encodeURIComponent(id)}/favorite`, json({ favorite })),
  /** Start (or restart) the record-gameplay → compose → render trailer job; read its progress. */
  startTrailer: (id: string) => motionApi<GameTrailer>(`/games/${encodeURIComponent(id)}/trailer`, json({})),
  trailer: (id: string) => motionApi<GameTrailer>(`/games/${encodeURIComponent(id)}/trailer`),
  /** The full instruction for the user's Agent (game id, brief and steps), for any workspace draft. */
  handoff: (id: string) => motionApi<GameHandoff>(`/games/${encodeURIComponent(id)}/handoff`),
};

export function formatPlays(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { notation: value >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value);
}

/** Prominent curated badge/filter tag for high-grossing mini-game templates. */
export const TOP_EARNING_TAG = 'TOP赚钱';

/** Match both canonical `TOP赚钱` and legacy lowercase `top赚钱` tags on game cards. */
export function isTopEarningGame(game: Pick<GameCard, 'tags'>): boolean {
  const needle = TOP_EARNING_TAG.toLowerCase();
  return Array.isArray(game.tags) && game.tags.some((tag) => tag.trim().toLowerCase() === needle);
}
