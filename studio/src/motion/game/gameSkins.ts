// Prebuilt looks and tunable numbers for game templates.
// A template declares them in its card (`remix` in templates/games/<id>/game.json) and ships the looks
// inside its own bundle under skins/<id>/, so a remix copy carries every look with it. The player swaps
// the look, drags numbers and drops in a hero picture before any Agent runs.
// Selections on a workspace copy are persisted to the backend (`game.json` + `remix-assets/`) so shared
// links, exports, and reloads match Studio, while browser storage keeps trial picks and instant UI state.
import { useSyncExternalStore } from 'react';
import type { GameCard, GameRemixAssetOverride, GameRemixSpec, GameRemixStateInput, HeroAiSubject, HeroAiView } from '../../../../shared/game-contract';
import { bundledGames, gameApi } from './gameCatalog';

export type GameSkin = GameRemixSpec['skins'][number];
export type GameParam = GameRemixSpec['params'][number];
export type GameSkinTemplate = GameRemixSpec & { id: string; orientation?: GameCard['orientation'] };
/** `hero` replaces the template's hero picture: a file in the game's bundle, or a small data URL the player uploaded. */
export type GameSkinSelection = { skinId: string; params: Record<string, number>; hero?: string };
/** What a copy was made from. The service should store this on the game record instead. */
export type GameCopyRecord = GameSkinSelection & {
  templateId: string; createdAt: number;
  /** The Agent redrew the hero inside the copy's own files: a drawn theme's hero must not cover it. Cleared by picking another theme. */
  agentHero?: boolean;
};
/** `chatId`: the conversation that holds the request, once one has seen it; only that one settles the edit. */
export type GameAgentEdit = { prompt: string; kind: 'swap' | 'gameplay'; startedAt: number; finishedAt?: number; chatId?: string };
/** What a remix-aware game reports to the Studio (`postMessage` with `type: 'og-state'`). */
export type GameRemixEvent = { event: string; mode?: string; level?: number; score?: number; goal?: number; timeLeft?: number };
export type ThemeAiPart = NonNullable<GameRemixSpec['themeAi']>['parts'][number];
/**
 * A theme the player had drawn with AI. Its pictures are small data URLs swapped into the running game by name
 * (`og-asset`), on top of the original look's files. Kept in this browser until the service stores theme files
 * in the copy's bundle (see GameRemixOptions.skinId).
 */
export type AiTheme = {
  id: string;
  templateId: string;
  /** The first words of the description, shown under the thumbnail. */
  name: string;
  prompt: string;
  /** Picture name in the game's bundle → data URL, or a copy-local `remix-assets/...` path when hydrated from disk. */
  assets: Record<string, string>;
  /** Set only for server-hydrated themes whose files live inside one copy's `remix-assets/` folder; never shared across games or persisted to localStorage. */
  copyId?: string;
  /** A frame of the game playing this theme (`thumbFrom: 'game'`), or until one is taken, the pictures laid out like one. */
  thumb?: string;
  thumbFrom?: 'game' | 'pictures';
  createdAt: number;
};
/** How a look appears in the panel, whether the template ships it or the player had it drawn. */
export type RemixLook = { id: string; name: string; thumbUrl: string | null; hero?: string; ai?: AiTheme };

export const ORIGINAL_SKIN_ID = 'original';

const safeId = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const safePath = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(value) && !value.includes('..');
const heroViews: HeroAiView[] = ['side', 'top-down', 'rear', 'front'];
const heroSubjects: HeroAiSubject[] = ['character', 'vehicle', 'object'];
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Keeps only well-formed looks and numbers from a card; a card without them yields null. */
export function readRemixSpec(card: Pick<GameCard, 'id' | 'orientation' | 'remix'> | null | undefined): GameSkinTemplate | null {
  const spec = card?.remix;
  if (!card || !spec || typeof spec !== 'object') return null;
  const skins = (Array.isArray(spec.skins) ? spec.skins : []).filter(skin => skin && safeId.test(skin.id) && typeof skin.name === 'string' && safePath(skin.thumb))
    .map(skin => ({
      id: skin.id, name: skin.name, thumb: skin.thumb,
      ...(safePath(skin.hero) ? { hero: skin.hero } : {}),
      heroes: (Array.isArray(skin.heroes) ? skin.heroes : []).filter(hero => hero && safeId.test(hero.id) && typeof hero.name === 'string' && safePath(hero.src)),
    }));
  const params = (Array.isArray(spec.params) ? spec.params : []).filter(param => param && safeId.test(param.id) && typeof param.label === 'string'
    && finite(param.min) && finite(param.max) && param.max > param.min && finite(param.step) && param.step > 0 && finite(param.default));
  const heroAsset = typeof spec.heroAsset === 'string' && safeId.test(spec.heroAsset) ? spec.heroAsset : undefined;
  const heroNoun = heroAsset && typeof spec.heroNoun === 'string' && /^[a-z][a-z -]{0,31}$/.test(spec.heroNoun) ? spec.heroNoun : undefined;
  const themeParts: ThemeAiPart[] = (spec.themeAi?.enabled && Array.isArray(spec.themeAi.parts) ? spec.themeAi.parts : [])
    .filter(part => part && safeId.test(part.asset) && ['scene', 'sky', 'hero', 'prop'].includes(part.role))
    .map(part => ({
      asset: part.asset, role: part.role,
      ...(safePath(part.file) ? { file: part.file } : {}),
      ...(finite(part.width) && part.width > 0 && part.width <= 4096 ? { width: Math.round(part.width) } : {}),
      ...(finite(part.height) && part.height > 0 && part.height <= 4096 ? { height: Math.round(part.height) } : {}),
      ...(typeof part.transparent === 'boolean' ? { transparent: part.transparent } : {}),
      ...(finite(part.clearTop) && part.clearTop > 0 && part.clearTop < 0.5 ? { clearTop: part.clearTop } : {}),
      ...(typeof part.describe === 'string' && part.describe.trim() ? { describe: part.describe.trim().slice(0, 400) } : {}),
      ...(heroViews.includes(part.view as HeroAiView) ? { view: part.view } : {}),
      ...(heroSubjects.includes(part.subject as HeroAiSubject) ? { subject: part.subject } : {}),
      ...(part.fit === 'cover' || part.fit === 'contain' ? { fit: part.fit } : {}),
    }))
    // The hero picture is seen and shaped as the hero drawing says, unless the part says otherwise.
    .map(part => (part.role !== 'hero' ? part : {
      ...part,
      ...(!part.view && heroViews.includes(spec.heroAi?.view as HeroAiView) ? { view: spec.heroAi!.view } : {}),
      ...(!part.subject && heroSubjects.includes(spec.heroAi?.subject as HeroAiSubject) ? { subject: spec.heroAi!.subject } : {}),
      // Without its own description the hero is named the way the panel names it (heroNoun, e.g. "rocket").
      ...(!part.describe && heroNoun ? { describe: `The player's ${heroNoun}` } : {}),
    }));
  if (skins.length < 2 && params.length === 0 && !heroAsset && themeParts.length === 0) return null;
  return {
    id: card.id,
    orientation: card.orientation,
    skins: skins.length ? skins : [{ id: ORIGINAL_SKIN_ID, name: 'Original version', thumb: 'cover.webp' }],
    params,
    ...(heroAsset ? { heroAsset } : {}),
    ...(heroNoun ? { heroNoun } : {}),
    ...(heroAsset && spec.heroAi?.enabled ? { heroAi: {
      enabled: true,
      ...(heroViews.includes(spec.heroAi.view as HeroAiView) ? { view: spec.heroAi.view } : {}),
      ...(heroSubjects.includes(spec.heroAi.subject as HeroAiSubject) ? { subject: spec.heroAi.subject } : {}),
    } } : {}),
    ...(themeParts.length ? { themeAi: { enabled: true, parts: themeParts } } : {}),
  };
}

const templates = new Map<string, GameSkinTemplate | null>();
/** The looks and numbers a built-in template declares, or null when it declares none. */
export function remixTemplateFor(gameId: string | null | undefined): GameSkinTemplate | null {
  if (!gameId) return null;
  if (!templates.has(gameId)) templates.set(gameId, readRemixSpec(bundledGames.find(game => game.id === gameId)));
  return templates.get(gameId) ?? null;
}

export function defaultSelection(template: GameSkinTemplate): GameSkinSelection {
  return { skinId: template.skins[0]?.id ?? ORIGINAL_SKIN_ID, params: {} };
}

export function paramValue(param: GameParam, selection: GameSkinSelection | null | undefined): number {
  const value = selection?.params[param.id];
  return finite(value) ? Math.min(param.max, Math.max(param.min, value)) : param.default;
}

export const AI_THEME_PREFIX = 'ai-';
export const isAiThemeId = (skinId: string | undefined): skinId is string => Boolean(skinId?.startsWith(AI_THEME_PREFIX));

/**
 * The look whose own files the game loads. A drawn theme plays on the original look's files with its pictures
 * swapped in live, so moving between the original and drawn themes never restarts the round.
 */
export function baseSkinId(template: GameSkinTemplate, skinId: string | undefined): string {
  const first = template.skins[0]?.id ?? ORIGINAL_SKIN_ID;
  if (!skinId || isAiThemeId(skinId)) return first;
  return template.skins.some(skin => skin.id === skinId) ? skinId : first;
}

/** The look a selection plays: a template look, or a theme the player had drawn (falls back to the original). */
export function lookFor(template: GameSkinTemplate, skinId: string | undefined, themes: Record<string, AiTheme> = state.aiThemes, copyId?: string): RemixLook {
  const ai = isAiThemeId(skinId) ? themes[skinId] : undefined;
  if (ai && ai.templateId === template.id && (!ai.copyId || ai.copyId === copyId)) {
    const heroAsset = template.heroAsset;
    return { id: ai.id, name: ai.name, thumbUrl: ai.thumb ?? null, ...(heroAsset && ai.assets[heroAsset] ? { hero: ai.assets[heroAsset] } : {}), ai };
  }
  const skin = template.skins.find(item => item.id === skinId) ?? template.skins[0];
  return { id: skin?.id ?? ORIGINAL_SKIN_ID, name: skin?.name ?? 'Original version', thumbUrl: skin ? gamePlayFileUrl(template.id, skin.thumb) : null, ...(skin?.hero ? { hero: skin.hero } : {}) };
}

/** Drawn themes for one template (plus any copy-local hydrated theme for `copyId`), newest first. */
export function aiThemesFor(templateId: string, themes: Record<string, AiTheme> = state.aiThemes, copyId?: string): AiTheme[] {
  return Object.values(themes)
    .filter(theme => theme.templateId === templateId && (!theme.copyId || theme.copyId === copyId))
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Only the numbers that differ from the template defaults; this is what travels to `gameApi.remix`. */
export function changedParams(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const param of template.params) {
    const value = paramValue(param, selection);
    if (value !== param.default) out[param.id] = value;
  }
  return out;
}

/** Every number with its current value, for a live `og-tune` message. */
export function allParams(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): Record<string, number> {
  return Object.fromEntries(template.params.map(param => [param.id, paramValue(param, selection)]));
}

export function isOriginalSelection(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): boolean {
  const skinId = selection?.skinId ?? template.skins[0]?.id;
  return skinId === template.skins[0]?.id && !selection?.hero && Object.keys(changedParams(template, selection)).length === 0;
}

export function formatParamValue(param: GameParam, value: number): string {
  const digits = Math.max(0, (String(param.step).split('.')[1] ?? '').length);
  const shown = value.toFixed(digits);
  return param.unit === '×' ? `×${shown}` : param.unit ? `${shown} ${param.unit}` : shown;
}

/** The look and numbers as the query a remix-aware game reads on load (`skin=sea&time=120`). */
export function playQuery(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): string {
  const query = new URLSearchParams();
  const skinId = selection?.skinId;
  if (skinId && skinId !== template.skins[0]?.id && template.skins.some(skin => skin.id === skinId)) query.set('skin', skinId);
  for (const [id, value] of Object.entries(changedParams(template, selection))) query.set(id, String(value));
  return query.toString();
}

/** A file inside a game's playable bundle. Asking for it makes the service fetch the bundle if needed. */
export const gamePlayFileUrl = (gameId: string, file: string) => `/motion-api/games/${encodeURIComponent(gameId)}/play/${file.split('/').map(encodeURIComponent).join('/')}`;

/** True for a hero picture kept in the game's bundle rather than uploaded by the player. */
export const isBundleHero = (hero: string | undefined): hero is string => Boolean(hero) && !hero!.startsWith('data:') && safePath(hero);

/** Where the Studio shows a hero picture from: the bundle file, or the uploaded data URL itself. */
export const heroPreviewUrl = (gameId: string, hero: string) => (isBundleHero(hero) ? gamePlayFileUrl(gameId, hero) : hero);

/** Shrinks a picked image to a small PNG data URL that fits a postMessage and browser storage. */
export async function heroDataUrl(file: Blob, maxSide = 256): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/png');
}

// ---- what the player picked, the copies made from it, and Agent edits (browser-side until the service stores them) -----

type RemixState = {
  selections: Record<string, GameSkinSelection>;
  copies: Record<string, GameCopyRecord>;
  agentEdits: Record<string, GameAgentEdit>;
  /** Template whose "make it mine" click is waiting for sign-in. */
  pendingMakeMine: string | null;
  /** Heroes the player uploaded or had drawn, per template, so they stay among the options. */
  heroLibrary: Record<string, Array<{ id: string; src: string; kind: 'upload' | 'ai' }>>;
  /** Themes the player had drawn, kept in local storage so a copy made with one still has it after a reload. */
  aiThemes: Record<string, AiTheme>;
  /** In-memory marker bumped after a copy's remix state finishes persisting to disk so share status refreshes. */
  syncedVersions: Record<string, string>;
  /** In-memory signal bumped when the player clicks a tile's "1-click reskin" button to reopen the panel. */
  panelOpenRequest: { gameId: string; seq: number } | null;
};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const SESSION_KEY = 'og.remix-flow.session.v3';
const COPIES_KEY = 'og.remix-flow.copies.v2';
const AI_THEMES_KEY = 'og.remix-flow.ai-themes.v1';
/** Drawn themes kept per template; themes a copy or the current pick uses are always kept on top of these. */
const AI_THEMES_PER_TEMPLATE = 6;
const read = <T,>(storage: 'sessionStorage' | 'localStorage', key: string, fallback: T): T => {
  try {
    const raw = window[storage].getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback;
  } catch { return fallback; }
};
const write = (storage: 'sessionStorage' | 'localStorage', key: string, value: unknown) => {
  try { window[storage].setItem(key, JSON.stringify(value)); } catch { /* private mode or full storage: state stays in memory */ }
};
const emptySession = (): Omit<RemixState, 'copies' | 'aiThemes' | 'syncedVersions' | 'panelOpenRequest'> => ({ selections: {}, agentEdits: {}, pendingMakeMine: null, heroLibrary: {} });
const initialState = (): RemixState => {
  const session = typeof window === 'undefined'
    ? emptySession()
    : read('sessionStorage', SESSION_KEY, emptySession());
  const copies = typeof window === 'undefined' ? {} : read<Record<string, GameCopyRecord>>('localStorage', COPIES_KEY, {});
  const aiThemes = typeof window === 'undefined' ? {} : read<Record<string, AiTheme>>('localStorage', AI_THEMES_KEY, {});
  return { ...session, copies, aiThemes, syncedVersions: {}, panelOpenRequest: null };
};
let state: RemixState = initialState();
/**
 * The themes this page knows plus any another tab stored since, so writing never drops another tab's theme
 * (the themes are stored as one entry).
 */
function withStoredThemes(): Record<string, AiTheme> {
  if (typeof window === 'undefined') return state.aiThemes;
  return { ...read<Record<string, AiTheme>>('localStorage', AI_THEMES_KEY, {}), ...state.aiThemes };
}
// Another tab drew or captured a theme: show it here too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== AI_THEMES_KEY) return;
    // What is stored now is the truth: a theme another tab evicted leaves here too, except one just drawn here
    // that only lives for this visit.
    const stored = read<Record<string, AiTheme>>('localStorage', AI_THEMES_KEY, {});
    const kept: Record<string, AiTheme> = {};
    if (keepThemeInMemory && state.aiThemes[keepThemeInMemory] && !stored[keepThemeInMemory]) {
      kept[keepThemeInMemory] = state.aiThemes[keepThemeInMemory];
    }
    for (const [id, theme] of Object.entries(state.aiThemes)) {
      if (theme.copyId) kept[id] = theme;
    }
    state = { ...state, aiThemes: { ...stored, ...kept } };
    emit();
  });
}
/** Local storage holds a few megabytes: when the themes do not fit, the oldest unused ones are left out of it. Returns the ids kept. */
function writeThemes(themes: Record<string, AiTheme>): Set<string> {
  const inUse = new Set([...Object.values(state.copies).map(copy => copy.skinId), ...Object.values(state.selections).map(pick => pick.skinId)]);
  // Copy-local hydrated themes reference disk files inside one copy's `remix-assets/` folder and stay in memory only.
  let kept = Object.values(themes).filter(theme => !theme.copyId).sort((a, b) => b.createdAt - a.createdAt);
  for (;;) {
    try {
      window.localStorage.setItem(AI_THEMES_KEY, JSON.stringify(Object.fromEntries(kept.map(theme => [theme.id, theme]))));
      return new Set(kept.map(theme => theme.id));
    } catch {
      const drop = [...kept].reverse().find(theme => !inUse.has(theme.id));
      if (!drop) return new Set();
      kept = kept.filter(theme => theme !== drop);
    }
  }
}
const setState = (next: RemixState) => {
  const themesChanged = next.aiThemes !== state.aiThemes;
  state = next;
  if (typeof window !== 'undefined') {
    const { copies, aiThemes, syncedVersions: _syncedVersions, panelOpenRequest: _panelOpenRequest, ...session } = next;
    write('sessionStorage', SESSION_KEY, session);
    write('localStorage', COPIES_KEY, copies);
    // Pictures are large: written only when the themes themselves changed. Themes left out of storage for room
    // leave the list too, so none can be picked that a reload would lose (except one just drawn, which stays for
    // this visit while the player is told it is not kept, and copy-local hydrated themes backed by disk files).
    if (themesChanged) {
      writeThemes(aiThemes);
      const stored = read<Record<string, AiTheme>>('localStorage', AI_THEMES_KEY, {});
      const evicted = Object.keys(aiThemes).filter(id => id !== keepThemeInMemory && !aiThemes[id]?.copyId && !stored[id]);
      if (evicted.length) state = { ...state, aiThemes: Object.fromEntries(Object.entries(aiThemes).filter(([id]) => !evicted.includes(id))) };
    }
  }
  emit();
};
let keepThemeInMemory: string | null = null;

export const useRemixState = () => useSyncExternalStore(subscribe, () => state, () => state);
export const useCopySyncedVersion = (copyId: string | null | undefined) =>
  useSyncExternalStore(
    subscribe,
    () => (copyId ? state.syncedVersions[copyId] ?? '' : ''),
    () => '',
  );
export const getRemixState = () => state;

export function setSkinSelection(templateId: string, selection: GameSkinSelection) {
  setState({ ...state, selections: { ...state.selections, [templateId]: selection } });
}
let panelOpenSeq = 0;
/** Signals the active `GameRemixHost` to ensure the 1-click reskin panel is open for `gameId`. */
export function requestRemixPanelOpen(gameId: string) {
  panelOpenSeq += 1;
  state = { ...state, panelOpenRequest: { gameId, seq: panelOpenSeq } };
  emit();
}
export function setPendingMakeMine(templateId: string | null) {
  if (state.pendingMakeMine !== templateId) setState({ ...state, pendingMakeMine: templateId });
}
export function addHeroToLibrary(templateId: string, src: string, kind: 'upload' | 'ai') {
  const existing = state.heroLibrary[templateId] ?? [];
  if (existing.some(item => item.src === src)) return;
  // Newest first, and only a handful: uploads are data URLs kept in browser storage.
  setState({ ...state, heroLibrary: { ...state.heroLibrary, [templateId]: [{ id: `${kind}-${Date.now().toString(36)}`, src, kind }, ...existing].slice(0, 4) } });
}
/**
 * Keeps a newly drawn theme (and trims the oldest ones nobody uses). Returns false when the browser could not
 * store it: the theme then plays in this visit only, and a copy made with it falls back to the original after a reload.
 */
export function saveAiTheme(theme: AiTheme): boolean {
  const latest = withStoredThemes();
  const inUse = new Set([...Object.values(state.copies).map(copy => copy.skinId), ...Object.values(state.selections).map(pick => pick.skinId), theme.id]);
  const others = aiThemesFor(theme.templateId, latest).filter(item => item.id !== theme.id);
  const dropped = new Set(others.slice(AI_THEMES_PER_TEMPLATE - 1).filter(item => !inUse.has(item.id)).map(item => item.id));
  const aiThemes = Object.fromEntries(Object.entries(latest).filter(([id]) => !dropped.has(id)));
  keepThemeInMemory = theme.id;
  setState({ ...state, aiThemes: { ...aiThemes, [theme.id]: theme } });
  if (typeof window === 'undefined') return true;
  return Boolean(read<Record<string, AiTheme>>('localStorage', AI_THEMES_KEY, {})[theme.id]);
}
/** Replaces a theme's stand-in thumbnail with a frame the game took while playing it; a frame already taken stays. */
export function setAiThemeThumb(themeId: string, thumb: string) {
  const theme = state.aiThemes[themeId];
  if (!theme || theme.thumbFrom === 'game') return;
  setState({ ...state, aiThemes: { ...withStoredThemes(), [themeId]: { ...theme, thumb, thumbFrom: 'game' } } });
}
/** Remembers which look, numbers and hero a copy was made with, until the service stores them. */
export function recordGameCopy(copyId: string, record: Omit<GameCopyRecord, 'createdAt'>) {
  setState({ ...state, copies: { ...state.copies, [copyId]: { ...record, createdAt: Date.now() } } });
}
export function updateGameCopy(copyId: string, selection: GameSkinSelection) {
  const existing = state.copies[copyId];
  if (!existing) return;
  const agentHero = existing.agentHero && existing.skinId === selection.skinId && !selection.hero;
  // Switching away from a copy-local hydrated theme prunes its disk files on the server, so drop the stale in-memory entry.
  const dropHydratedId = existing.skinId !== selection.skinId && state.aiThemes[existing.skinId]?.copyId === copyId
    ? existing.skinId
    : null;
  const nextThemes = dropHydratedId
    ? Object.fromEntries(Object.entries(state.aiThemes).filter(([id]) => id !== dropHydratedId))
    : state.aiThemes;
  setState({
    ...state,
    aiThemes: nextThemes,
    copies: { ...state.copies, [copyId]: { templateId: existing.templateId, createdAt: existing.createdAt, ...selection, ...(agentHero ? { agentHero } : {}) } },
  });
}
export function startAgentEdit(copyId: string, edit: Pick<GameAgentEdit, 'prompt' | 'kind'>) {
  setState({ ...state, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, startedAt: Date.now() } } });
}
/** The conversation that holds this hand-off's request claims it, so another one showing the copy leaves it alone. */
export function claimAgentEdit(copyId: string, chatId: string) {
  const edit = state.agentEdits[copyId];
  if (!edit || edit.finishedAt || edit.chatId) return;
  setState({ ...state, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, chatId } } });
}
export function finishAgentEdit(copyId: string) {
  const edit = state.agentEdits[copyId];
  if (!edit || edit.finishedAt) return;
  // The Agent redrew the hero inside the copy's own files: the picture picked earlier must not cover it.
  const copy = state.copies[copyId];
  const copies = edit.kind === 'swap' && copy && (copy.hero || isAiThemeId(copy.skinId))
    ? { ...state.copies, [copyId]: { templateId: copy.templateId, createdAt: copy.createdAt, skinId: copy.skinId, params: copy.params, ...(isAiThemeId(copy.skinId) ? { agentHero: true } : {}) } }
    : state.copies;
  setState({ ...state, copies, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, finishedAt: Date.now() } } });
}

export function clearAgentEdit(copyId: string) {
  if (!state.agentEdits[copyId]) return;
  const { [copyId]: _removed, ...rest } = state.agentEdits;
  setState({ ...state, agentEdits: rest });
}

function fitForThemePart(part: ThemeAiPart | undefined): 'cover' | 'contain' {
  if (part?.fit) return part.fit;
  if (!part) return 'contain';
  const cutOut = part.transparent ?? (part.role === 'hero' || part.role === 'prop');
  return cutOut ? 'contain' : 'cover';
}

/**
 * Builds the server-persistable remix payload for a selection (built-in look or AI-drawn theme,
 * changed numbers, custom/preset hero, and theme asset overrides).
 */
export function buildRemixStateInput(
  template: GameSkinTemplate | null,
  selection: GameSkinSelection,
  options?: { aiThemes?: Record<string, AiTheme>; agentHero?: boolean; copyId?: string },
): GameRemixStateInput {
  const params = template ? changedParams(template, selection) : selection.params;
  const themes = options?.aiThemes ?? state.aiThemes;
  const aiTheme = isAiThemeId(selection.skinId) ? themes[selection.skinId] : undefined;
  let assets: Record<string, GameRemixAssetOverride> | undefined;
  if (
    aiTheme
    && (!template || aiTheme.templateId === template.id)
    && (!aiTheme.copyId || aiTheme.copyId === options?.copyId)
  ) {
    const entries: Record<string, GameRemixAssetOverride> = {};
    for (const [name, src] of Object.entries(aiTheme.assets)) {
      if (options?.agentHero && name === template?.heroAsset) continue;
      const part = template?.themeAi?.parts.find(item => item.asset === name);
      entries[name] = { src, fit: fitForThemePart(part) };
    }
    if (Object.keys(entries).length > 0) assets = entries;
  }
  const heroAsset = template?.heroAsset;
  const hero = heroAsset && selection.hero ? selection.hero : undefined;
  return {
    skinId: selection.skinId,
    ...(Object.keys(params).length > 0 ? { params } : {}),
    ...(hero && heroAsset ? { hero, heroAsset } : heroAsset && assets ? { heroAsset } : {}),
    ...(assets ? { assets } : {}),
    ...(options?.agentHero ? { agentHero: true } : {}),
  };
}

type RemixSaveQueueEntry = {
  latest: GameRemixStateInput;
  onSaved?: (game: GameCard) => void;
  dirty: boolean;
  promise: Promise<GameCard | null>;
};
const pendingRemixSaves = new Map<string, RemixSaveQueueEntry>();

function markCopySynced(copyId: string, version: string) {
  if (state.syncedVersions[copyId] === version) return;
  state = { ...state, syncedVersions: { ...state.syncedVersions, [copyId]: version } };
  emit();
}

/**
 * Persists a workspace copy's remix state to the backend, coalescing rapid edits per game
 * so disk state always ends up matching the latest selection without out-of-order races.
 */
export function persistGameCopy(
  copyId: string,
  payload: GameRemixStateInput,
  onSaved?: (game: GameCard) => void,
): Promise<GameCard | null> {
  const existing = pendingRemixSaves.get(copyId);
  if (existing) {
    existing.latest = payload;
    existing.onSaved = onSaved ?? existing.onSaved;
    existing.dirty = true;
    return existing.promise;
  }
  const entry: RemixSaveQueueEntry = {
    latest: payload,
    onSaved,
    dirty: true,
    promise: Promise.resolve(null),
  };
  const run = (async (): Promise<GameCard | null> => {
    let lastSaved: GameCard | null = null;
    try {
      while (entry.dirty) {
        entry.dirty = false;
        const currentPayload = entry.latest;
        const callback = entry.onSaved;
        try {
          const saved = await gameApi.saveRemixState(copyId, currentPayload);
          lastSaved = saved;
          markCopySynced(copyId, `${saved.updatedAt}:${Date.now()}`);
          callback?.(saved);
        } catch {
          // Keep local preview responsive even if the server is temporarily unreachable.
        }
      }
      return lastSaved;
    } finally {
      if (pendingRemixSaves.get(copyId) === entry) pendingRemixSaves.delete(copyId);
    }
  })();
  entry.promise = run;
  pendingRemixSaves.set(copyId, entry);
  return run;
}

/** True while a remix state save for `copyId` is still in flight. */
export function hasPendingRemixSaves(copyId: string): boolean {
  return pendingRemixSaves.has(copyId);
}

/** Waits for any in-flight remix state persistence for `copyId` before reading share status or publishing. */
export async function flushPendingRemixSaves(copyId: string): Promise<void> {
  while (pendingRemixSaves.has(copyId)) {
    const entry = pendingRemixSaves.get(copyId);
    if (!entry) break;
    await entry.promise.catch(() => {});
  }
}

/** Rebuilds local copy state from a server `GameCard.remixState` when opened in a fresh browser/session. */
export function hydrateGameCopyFromServer(game: Pick<GameCard, 'id' | 'remixOf' | 'remixState'> | null | undefined) {
  if (!game?.remixOf || !game.remixState) return;
  if (state.copies[game.id]) return;
  const template = remixTemplateFor(game.remixOf);
  if (!template) return;
  const persisted = game.remixState;
  let nextThemes = state.aiThemes;
  if (isAiThemeId(persisted.skinId) && persisted.assets && !state.aiThemes[persisted.skinId]) {
    const assets: Record<string, string> = {};
    for (const [name, override] of Object.entries(persisted.assets)) assets[name] = override.src;
    const firstSrc = Object.values(assets)[0];
    nextThemes = {
      ...state.aiThemes,
      [persisted.skinId]: {
        id: persisted.skinId,
        templateId: template.id,
        copyId: game.id,
        name: 'AI theme',
        prompt: '',
        assets,
        ...(firstSrc ? { thumb: gamePlayFileUrl(game.id, firstSrc), thumbFrom: 'pictures' as const } : {}),
        createdAt: Date.now(),
      },
    };
  }
  const copyRecord: GameCopyRecord = {
    templateId: template.id,
    skinId: persisted.skinId,
    params: persisted.params ?? {},
    ...(persisted.hero ? { hero: persisted.hero } : {}),
    ...(persisted.agentHero ? { agentHero: true } : {}),
    createdAt: Date.now(),
  };
  setState({
    ...state,
    aiThemes: nextThemes,
    copies: { ...state.copies, [game.id]: copyRecord },
  });
}

/** Test seam. */
export function resetGameSkinsForTest() {
  pendingRemixSaves.clear();
  panelOpenSeq = 0;
  state = { ...emptySession(), copies: {}, aiThemes: {}, syncedVersions: {}, panelOpenRequest: null };
  emit();
}
