import type { GameCard } from '../../../../shared/game-contract';

export type GameReactionKind = 'like' | 'dislike';
export type GameReactionValue = GameReactionKind | null;

const REACTIONS_STORAGE_KEY = 'om.game-feed.reactions.v1';
const MAX_STORED_REACTIONS = 500;

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readAllStoredGameReactions(
  storage: Storage | null = getSafeStorage(),
): Record<string, GameReactionKind> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(REACTIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, GameReactionKind> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k && (v === 'like' || v === 'dislike')) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function readStoredGameReaction(
  gameId: string,
  storage: Storage | null = getSafeStorage(),
): GameReactionValue {
  const key = gameId.trim();
  if (!key) return null;
  const map = readAllStoredGameReactions(storage);
  return map[key] ?? null;
}

export function writeStoredGameReaction(
  gameId: string,
  reaction: GameReactionValue,
  storage: Storage | null = getSafeStorage(),
): void {
  const key = gameId.trim();
  if (!key || !storage) return;
  try {
    const map = readAllStoredGameReactions(storage);
    delete map[key];
    if (reaction) {
      map[key] = reaction;
    }
    const entries = Object.entries(map);
    const trimmed =
      entries.length > MAX_STORED_REACTIONS
        ? Object.fromEntries(entries.slice(-MAX_STORED_REACTIONS))
        : map;
    storage.setItem(REACTIONS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    /* Reaction persistence is best-effort. */
  }
}

export function toggleGameReaction(
  gameId: string,
  target: GameReactionKind,
  fallbackCurrent: GameReactionValue = null,
  storage: Storage | null = getSafeStorage(),
): GameReactionValue {
  const stored = readStoredGameReaction(gameId, storage);
  const current = stored ?? fallbackCurrent;
  const next: GameReactionValue = current === target ? null : target;
  writeStoredGameReaction(gameId, next, storage);
  return next;
}

export function resolveEffectiveGameReaction(
  game: Pick<GameCard, 'id' | 'reaction'>,
  storage: Storage | null = getSafeStorage(),
): GameReactionValue {
  const stored = readStoredGameReaction(game.id, storage);
  if (stored !== null) return stored;
  if (game.reaction === 1) return 'like';
  if (game.reaction === -1) return 'dislike';
  return null;
}

export function reactionToApiValue(reaction: GameReactionValue): -1 | 0 | 1 {
  if (reaction === 'like') return 1;
  if (reaction === 'dislike') return -1;
  return 0;
}
